import React, { useMemo, useState } from "react";
import "./Projects.css";

// All amounts are in SGD. Interest rates are annual percentages.
const LAWYER_FEE = 2500;
const VALUATION_FEE = 120;
const BTO_APPLICATION_FEE = 10;
const MSR = 0.30;
const LTV = 0.75;
const ASSESSMENT_FLOOR = 3;

const money = n => Math.round((Math.max(0, Number(n) || 0) + Number.EPSILON) * 100) / 100;
const round = n => Math.round((n + Number.EPSILON) * 100) / 100;
const has = value => value !== '' && value !== null && value !== undefined;
function valid(value, min = 0, max = 100000000) {
  if (!has(value)) return false;
  const n = Number(value);
  return Number.isFinite(n) && n >= min && n <= max;
}
function number(value) {
  return valid(value) ? Number(value) : 0;
}
function feeForType(type) {
  return type === '2-room' || type === '1-room' ? 40 : 80;
}
function bookingFee(type) {
  return type === '2-room' ? 500 : type === '3-room' ? 1000 : 2000;
}

function monthlyPayment(principal, annualRate, years) {
  const n = Math.round(years * 12);
  if (!(n > 0) || !(principal > 0)) return 0;
  const rate = annualRate / 1200;
  if (rate === 0) return principal / n;
  return principal * rate / (-Math.expm1(-n * Math.log1p(rate)));
}
function principalFromPayment(payment, annualRate, years) {
  const n = Math.round(years * 12);
  if (!(n > 0) || !(payment > 0)) return 0;
  const rate = annualRate / 1200;
  if (rate === 0) return payment * n;
  return payment * (-Math.expm1(-n * Math.log1p(rate))) / rate;
}

function calculateSale(values) {
  const salePrice = money(values.salePrice);
  const owner1Cpf = money(values.owner1Cpf);
  const owner2Cpf = money(values.owner2Cpf);
  const outstandingLoan = money(values.outstandingLoan);
  const submissionFee = feeForType(values.hdbType);
  const grossGain = round(salePrice - owner1Cpf - owner2Cpf - outstandingLoan);
  const totalExpenses = submissionFee + LAWYER_FEE;
  return {
    salePrice, owner1Cpf, owner2Cpf, outstandingLoan, submissionFee,
    grossGain, totalExpenses, netProfit: round(grossGain - totalExpenses)
  };
}

// User-requested income-weighted age is a planning estimate, not HDB's
// binding assessment. A supplied HFE amount/tenure bypasses this estimate.
function calculateLoan(values) {
  const { useHfe } = values;
  const income1 = number(values.income1);
  const income2 = number(values.income2);
  const totalIncome = income1 + income2;
  const validAge1 = valid(values.age1, 18, 100);
  const validAge2 = valid(values.age2, 18, 100);
  const agesReady = (income1 === 0 || validAge1) && (income2 === 0 || validAge2);
  const iwaa = totalIncome > 0 && agesReady
    ? (income1 * number(values.age1) + income2 * number(values.age2)) / totalIncome
    : null;
  const lease = valid(values.leaseYears, 1, 99) ? Number(values.leaseYears) : null;
  const maxTenure = iwaa === null ? null : Math.max(0, Math.floor(Math.min(
    25, 65 - iwaa, lease === null ? 25 : lease - 20
  )));
  const inputYears = number(values.years);
  const years = maxTenure === null ? 0 : Math.min(inputYears, maxTenure);
  const repaymentRate = number(values.interest);
  const stressRate = Math.max(ASSESSMENT_FLOOR, repaymentRate);
  const msrPayment = money(totalIncome * MSR);
  const youngest = Math.min(...[validAge1 ? Number(values.age1) : Infinity, validAge2 ? Number(values.age2) : Infinity]);
  const leaseWarning = lease !== null && Number.isFinite(youngest) && lease + youngest < 95;
  if (useHfe) {
    const approved = valid(values.hfeAmount) && valid(values.hfeYears, 1, 25) && valid(values.hfeRate, 0, 20);
    const amount = approved ? money(values.hfeAmount) : 0;
    const term = approved ? number(values.hfeYears) : 0;
    const rate = approved ? number(values.hfeRate) : 0;
    return {
      ready: approved, mode: 'hfe', amount, years: term, rate,
      monthly: monthlyPayment(amount, rate, term), leaseWarning
    };
  }
  const ready = iwaa !== null && valid(values.years, 1, 25) && valid(values.interest, 0, 20);
  const amount = ready ? Math.floor(principalFromPayment(msrPayment, stressRate, years) * 100) / 100 : 0;
  return {
    ready, mode: 'estimate', totalIncome, iwaa, maxTenure, years, rate: repaymentRate,
    stressRate, msrPayment, amount, monthly: monthlyPayment(amount, repaymentRate, years), leaseWarning
  };
}

function calculatePurchase(values, isBto = false) {
  const price = money(values.price);
  const valuation = !isBto && valid(values.valuation, 1) ? money(values.valuation) : price;
  const valueBasis = Math.min(price, valuation);
  const cov = money(price - valueBasis);
  const cpf1 = money(values.cpf1);
  const cpf2 = money(values.cpf2);
  const grant = money(values.grant);
  const proximity = isBto ? 0 : money(values.proximity);
  const totalCpf = money(cpf1 + cpf2);
  const totalGrant = money(grant + proximity);
  const funds = money(totalCpf + totalGrant);
  const facility = calculateLoan(values);
  const ltvCap = Math.floor(valueBasis * LTV * 100) / 100;
  const loanAvailable = Math.min(facility.amount, ltvCap);
  // User's requested signed formula. Negative means funds can reduce the loan.
  const rawGap = round(price - loanAvailable - funds);
  // COV cannot be covered with CPF or an HDB housing loan.
  const purchaseCash = money(Math.max(rawGap, cov, 0));
  const loanRequired = money(Math.min(loanAvailable, Math.max(0, price - purchaseCash - funds)));
  const excessLoanReduction = money(loanAvailable - loanRequired);
  const unusedFunds = money(Math.max(0, funds - (price - purchaseCash - loanRequired)));
  const monthly = monthlyPayment(loanRequired, facility.rate, facility.years);
  const submissionFee = isBto ? BTO_APPLICATION_FEE : feeForType(values.hdbType);
  const valuationFee = isBto ? 0 : VALUATION_FEE;
  const totalFees = submissionFee + valuationFee + LAWYER_FEE;
  return {
    ready: facility.ready && price > 0, price, valuation, cov, cpf1, cpf2, grant, proximity,
    totalCpf, totalGrant, funds, facility, ltvCap, loanAvailable, rawGap, purchaseCash,
    loanRequired, excessLoanReduction, unusedFunds, monthly, submissionFee,
    valuationFee, totalFees, cashIncludingFees: money(purchaseCash + totalFees),
    btoBooking: bookingFee(values.hdbType),
    btoSigning: money(price * .10),
    btoAtKeys: money(price * .90 - loanRequired)
  };
}


const HDB_TYPES = [
  { value: "2-room", label: "2-Room Flexi" },
  { value: "3-room", label: "3-Room" },
  { value: "4-room", label: "4-Room" },
  { value: "5-room", label: "5-Room" },
  { value: "executive", label: "Executive / Maisonette" }
];
const MODES = [
  { value: "sell-hdb", label: "Selling HDB" },
  { value: "buy-resale", label: "Buying Resale HDB" },
  { value: "buy-bto", label: "Buying BTO" },
  { value: "sell-condo", label: "Selling Condo" },
  { value: "buy-condo", label: "Buying Condo" }
];
const INITIAL_SALE = {
  hdbType: "3-room", salePrice: "", owner1Cpf: "", owner2Cpf: "", outstandingLoan: ""
};
const INITIAL_PURCHASE = {
  hdbType: "4-room", age1: "", income1: "", age2: "", income2: "",
  years: "25", interest: "2.6", useHfe: false, hfeAmount: "",
  hfeYears: "25", hfeRate: "2.6", cpf1: "", cpf2: "", grant: "",
  proximity: "", price: "", valuation: "", leaseYears: ""
};
const currency = new Intl.NumberFormat("en-SG", {
  style: "currency", currency: "SGD", minimumFractionDigits: 2, maximumFractionDigits: 2
});
const dollars = n => currency.format(Number.isFinite(n) ? n : 0);
const whole = n => currency.format(n).replace(/\.00$/, "");
const rateLabel = n => Number(n).toLocaleString("en-SG", { maximumFractionDigits: 2 }) + "%";
const DASH = "—";

function useFields(initial) {
  const [values, setValues] = useState(initial);
  const update = (name, value) => setValues(previous => ({ ...previous, [name]: value }));
  return [values, update];
}
function Heading({ title, description }) {
  return (
    <div className="calc-group-heading">
      <h3>{title}</h3>
      {description && <p>{description}</p>}
    </div>
  );
}
function NumberField({ id, label, value, onChange, money = false, min = 0, max = 100000000, step = "0.01", placeholder, unit, hint }) {
  const invalid = value !== "" && !valid(value, min, max);
  return (
    <div className="calc-field">
      <label htmlFor={id}>{label}</label>
      <div className={`calc-input ${invalid ? "calc-invalid" : ""}`}>
        {money && <span className="calc-unit">S$</span>}
        <input id={id} type="number" inputMode="decimal" min={min} max={max} step={step}
          value={value} placeholder={placeholder || (money ? "0.00" : "0")}
          aria-invalid={invalid} aria-describedby={invalid ? `${id}-error` : hint ? `${id}-hint` : undefined}
          onChange={e => onChange(e.target.value)} />
        {unit && <span className="calc-unit calc-suffix">{unit}</span>}
      </div>
      {invalid ? <small id={`${id}-error`} className="calc-error">Enter a value from {min.toLocaleString("en-SG")} to {max.toLocaleString("en-SG")}.</small>
        : hint && <small id={`${id}-hint`} className="calc-hint">{hint}</small>}
    </div>
  );
}
function FlatType({ id, value, onChange, isBto = false }) {
  return (
    <div className="calc-field">
      <label htmlFor={id}>HDB type</label>
      <select id={id} value={value} onChange={e => onChange(e.target.value)}>
        {HDB_TYPES.filter(type => !isBto || type.value !== "executive").map(type => <option key={type.value} value={type.value}>{type.label}</option>)}
      </select>
    </div>
  );
}
function Row({ label, amount, value, deduction = false, strong = false }) {
  return (
    <div className={`calc-row ${strong ? "calc-row-total" : ""}`}>
      <span>{label}</span>
      <strong>{value ?? (deduction ? "− " : "") + dollars(amount)}</strong>
    </div>
  );
}
function Result({ label, amount, description, negative = false, muted = false }) {
  return (
    <div className={`calc-result ${negative ? "calc-result-negative" : ""} ${muted ? "calc-result-muted" : ""}`}>
      <span>{label}</span>
      <strong>{amount === null ? DASH : dollars(amount)}</strong>
      {description && <small>{description}</small>}
    </div>
  );
}

function ResaleTimeline({ selling, submissionFee }) {
  const stages = [
    { title: selling ? "Market property" : "Search for property", note: selling ? "Register Intent to Sell; agree on price." : "Obtain HFE; find a suitable flat.", timing: "Start" },
    { title: selling ? "Issue OTP" : "Receive OTP", note: selling ? "Collect $1–$1,000 option fee." : "Pay $1–$1,000 option fee.", timing: "Option date" },
    { title: "Exercise OTP", note: selling ? "Collect agreed exercise fee (e.g. $1–$4,000)." : "Pay agreed exercise fee (e.g. $1–$4,000).", timing: "Within 21 days" },
    { title: "Submit to HDB", note: `${whole(submissionFee)} per party; both submit within 7 days of each other.`, timing: "7–90 days (agreed in OTP)" },
    { title: "HDB acceptance", note: "HDB checks complete application and documents.", timing: "Within 28 working days" },
    { title: "Resale completion", note: "Endorse documents; HDB approval before completion.", timing: "About 8 weeks from acceptance" }
  ];
  return (
    <Timeline title={selling ? "HDB selling timeline" : "HDB resale buying timeline"} stages={stages}>
      <p>Option and exercise fees together cannot exceed $5,000. The 7–90-day submission window is an illustrative negotiated timeframe; the signed OTP governs. Completion timing is subject to HDB confirmation.</p>
      {!selling && <p>Request for Value: submit by the next working day after OTP if using CPF or a housing loan; processing fee $120.</p>}
      <a href="https://www.hdb.gov.sg/buying-a-flat/resale-flats/process-for-buying-a-resale-flat/overview" target="_blank" rel="noreferrer">HDB resale process</a>
    </Timeline>
  );
}

function Timeline({ title, stages, children }) {
  return (
    <section className="calc-timeline">
      <div className="calc-timeline-heading">
        <h3>{title}</h3>
        <span>Illustrative milestones</span>
      </div>
      <ol className="calc-timeline-track" style={{ "--stage-count": stages.length }}>
        {stages.map((stage, i) => (
          <li key={stage.title} className="calc-milestone">
            <div className="calc-marker"><span>{i + 1}</span></div>
            <div className="calc-milestone-content">
              <span className="calc-time">{stage.timing}</span>
              <h4>{stage.title}</h4>
              <p>{stage.note}</p>
            </div>
          </li>
        ))}
      </ol>
      <div className="calc-timeline-notes">{children}</div>
    </section>
  );
}

function BtoTimeline({ data, flatType }) {
  const stages = [
    { title: "Ballot for flat", timing: "Application", note: "Apply and pay the $10 application fee." },
    { title: "Select flat", timing: "Booking appointment", note: `Pay ${whole(bookingFee(flatType))} option fee. Counts toward downpayment.` },
    { title: "Sign Agreement for Lease", timing: "Typically around 6 months; within 9 months", note: data.price > 0 ? `10% downpayment: ${whole(data.btoSigning)} (less booking fee).` : "Pay 10% of the price, less booking fee." },
    { title: "Collect keys", timing: "Upon completion", note: data.ready ? `Balance after loan: ${whole(data.btoAtKeys)} (CPF/cash, subject to available funds).` : "Pay remaining purchase price after deducting the housing loan." }
  ];
  return (
    <Timeline title="BTO purchase timeline" stages={stages}>
      <p><strong>Do note:</strong> Under the standard HDB housing-loan payment schedule, if the final loan is less than 75% of the purchase price, the balance payable upon key collection is more than 15% (before applying CPF savings and grants). A different payment schedule may apply to eligible staggered or deferred downpayment cases.</p>
      <a href="https://www.hdb.gov.sg/buying-a-flat/bto-sbf-and-open-booking-of-flats/process-for-buying-a-new-flat/sign-agreement-for-lease" target="_blank" rel="noreferrer">HDB Agreement for Lease and downpayment</a>
    </Timeline>
  );
}

function SellHdb({ values, update }) {
  const result = useMemo(() => calculateSale(values), [values]);
  const field = (name, label, hint) => <NumberField id={`sell-${name}`} label={label} value={values[name]} onChange={v => update(name, v)} money hint={hint} />;
  const invalid = ["salePrice", "owner1Cpf", "owner2Cpf", "outstandingLoan"].some(k => values[k] !== "" && !valid(values[k]));
  const ready = !invalid && valid(values.salePrice, .01);
  return (
    <>
      <div className="financial-layout calc-layout">
        <div className="financial-form calc-form">
          <Heading title="Property details" />
          <FlatType id="sell-type" value={values.hdbType} onChange={v => update("hdbType", v)} />
          {field("salePrice", "Estimated HDB sale price")}
          <div className="calc-section-divider" />
          <Heading title="CPF refund" description="Include CPF principal used and accrued interest for each owner." />
          {field("owner1Cpf", "Owner 1 CPF usage")}
          {field("owner2Cpf", "Owner 2 CPF usage")}
          <div className="calc-section-divider" />
          <Heading title="Outstanding loan" />
          {field("outstandingLoan", "Remaining housing loan", "Enter the estimated redemption amount.")}
        </div>
        <aside className="financial-summary calc-summary" aria-live="polite">
          <h3>Estimated Sales Proceeds</h3>
          {!ready && <p className="calc-notice">Enter a valid sale price to estimate your proceeds.</p>}
          <Row label="HDB sale price" amount={result.salePrice} />
          <Row label="Owner 1 CPF refund" amount={result.owner1Cpf} deduction />
          <Row label="Owner 2 CPF refund" amount={result.owner2Cpf} deduction />
          <Row label="Outstanding loan" amount={result.outstandingLoan} deduction />
          <Row label="Gross gain" amount={result.grossGain} strong />
          <div className="calc-fees">
            <h4>Estimated expenses</h4>
            <Row label="Resale submission" amount={result.submissionFee} />
            <Row label="Lawyer fee (estimate)" amount={LAWYER_FEE} />
            <Row label="Total expenses" amount={result.totalExpenses} strong />
          </div>
          <Result label="Estimated Net Cash Return" amount={ready ? result.netProfit : null} negative={ready && result.netProfit < 0}
            description={ready && result.netProfit < 0 ? "Estimated funding deficit. Actual CPF refund and loan settlement may differ." : "After CPF, outstanding loan and listed fees"} />
          <p className="calc-caveat">Indicative only. Excludes agent commission, early redemption penalties and other applicable costs. Actual CPF refunds and legal fees may differ.</p>
        </aside>
      </div>
      <ResaleTimeline selling submissionFee={result.submissionFee} />
    </>
  );
}

function PurchaseHdb({ values, update, isBto }) {
  const loan = useMemo(() => calculateLoan(values), [values]);
  const result = useMemo(() => calculatePurchase(values, isBto), [values, isBto]);
  const prefix = isBto ? "bto" : "resale";
  const input = (name, label, options = {}) => <NumberField id={`${prefix}-${name}`} label={label} value={values[name]}
    onChange={v => update(name, v)} {...options} />;
  const age = name => input(name, "Age", { min: 18, max: 100, step: "1", unit: "yrs", placeholder: "e.g. 32" });
  const income = name => input(name, "Gross monthly income", { money: true });
  const amount = (name, label, hint) => input(name, label, { money: true, hint });
  const activeLoanFields = values.useHfe ? [
    ["hfeAmount", 0, 100000000], ["hfeYears", 1, 25], ["hfeRate", 0, 20]
  ] : [
    ["age1", 18, 100], ["age2", 18, 100], ["income1", 0, 100000000], ["income2", 0, 100000000],
    ["years", 1, 25], ["interest", 0, 20]
  ];
  const inputRules = [...activeLoanFields, ["price", .01, 100000000], ["cpf1", 0, 100000000], ["cpf2", 0, 100000000], ["grant", 0, 100000000],
    ...(!isBto ? [["proximity", 0, 100000000], ["valuation", 1, 100000000]] : []), ["leaseYears", 1, 99]];
  const invalid = inputRules.some(([name, min, max]) => values[name] !== "" && !valid(values[name], min, max));
  const ready = result.ready && !invalid;
  const value = amount => ready ? dollars(amount) : DASH;
  const priceReady = valid(values.price, .01);
  const loanReady = loan.ready && !activeLoanFields.some(([name,min,max]) => values[name] !== "" && !valid(values[name],min,max));

  return (
    <>
      <div className="financial-layout calc-layout">
        <div className="financial-form calc-form">
          <Heading title="Housing loan" description="Estimate your loan using IWAA (income-weighted average age) and a Karl's Mortgage-style amortisation calculation, or use your HFE details." />
          <label className="calc-check">
            <input type="checkbox" checked={values.useHfe} onChange={e => update("useHfe", e.target.checked)} />
            <span><strong>Use HFE stated loan amount</strong><small>Disables the income-based mortgage estimator.</small></span>
          </label>

          <fieldset className="calc-estimator" disabled={values.useHfe}>
            <legend>IWAA &amp; mortgage estimate</legend>
            <h4>Owner 1</h4>
            <div className="calc-two">{age("age1")}{income("income1")}</div>
            <h4>Owner 2 <small>(optional)</small></h4>
            <div className="calc-two">{age("age2")}{income("income2")}</div>
            <div className="calc-two">
              {input("years", "Requested loan tenure", { min: 1, max: 25, step: "1", unit: "yrs" })}
              {input("interest", "Annual interest rate", { min: 0, max: 20, unit: "%" })}
            </div>
            <div className="calc-loan-estimate">
              {values.useHfe ? <p>Mortgage estimator disabled — HFE loan details are used.</p> : loanReady ? <>
                <Row label="Income-weighted average age" value={loan.iwaa === null ? DASH : loan.iwaa.toFixed(1) + " years"} />
                <Row label="Maximum estimated tenure" value={loan.maxTenure + " years"} />
                <Row label="Applied tenure" value={loan.years + " years"} />
                <Row label="MSR (30%) monthly limit" amount={loan.msrPayment} />
                <Row label="Loan assessment rate" value={rateLabel(loan.stressRate)} />
                <Row label="Estimated maximum loan" amount={loan.amount} strong />
                <Row label="Monthly repayment at entered rate" amount={loan.monthly} />
              </> : <p>Enter an age and gross income for at least one earning owner. Estimated maximum loan and monthly payment will appear here.</p>}
            </div>
          </fieldset>

          {values.useHfe && (
            <fieldset className="calc-estimator calc-hfe">
              <legend>HFE approved loan details</legend>
              {amount("hfeAmount", "HFE stated maximum loan")}
              <div className="calc-two">
                {input("hfeYears", "Approved loan tenure", { min: 1, max: 25, step: "0.5", unit: "yrs" })}
                {input("hfeRate", "Annual interest rate", { min: 0, max: 20, unit: "%" })}
              </div>
            </fieldset>
          )}
          <div className="calc-section-divider" />
          <Heading title="CPF savings &amp; housing grants" description="Enter the amount available to use for this purchase. Do not include housing grants already counted in CPF OA." />
          <div className="calc-two">
            {amount("cpf1", "Owner 1 CPF OA")}
            {amount("cpf2", "Owner 2 CPF OA")}
          </div>
          {amount("grant", isBto ? "Housing grant (e.g. EHG)" : "Housing grant (excluding PHG)")}
          {!isBto && amount("proximity", "Proximity Housing Grant")}
          <div className="calc-mini-totals">
            <Row label="Total CPF OA" amount={result.totalCpf} />
            <Row label="Total grants available" amount={result.totalGrant} strong />
          </div>
          <div className="calc-section-divider" />
          <Heading title="Property details" />
          <FlatType id={`${prefix}-type`} value={values.hdbType} onChange={v => update("hdbType", v)} isBto={isBto} />
          {amount("price", "HDB purchase price")}
          {!isBto && amount("valuation", "HDB valuation (optional)", "Leave blank to assume the valuation equals purchase price.")}
          {input("leaseYears", "Remaining lease (optional)", { min: 1, max: 99, step: "1", unit: "yrs", placeholder: isBto ? "99" : "e.g. 70", hint: "An older lease may reduce the eligible loan and CPF usage." })}
        </div>
        <aside className="financial-summary calc-summary" aria-live="polite">
          <h3>Purchase Summary</h3>
          {!ready && <p className="calc-notice">{invalid ? "Correct the highlighted inputs to calculate." : "Enter the price and loan details to see your purchase estimates."}</p>}
          <Row label="HDB purchase price" value={priceReady ? dollars(result.price) : DASH} />
          {!isBto && <Row label="Cash over valuation" value={priceReady ? dollars(result.cov) : DASH} />}
          <Row label="Estimated or approved loan limit" value={loanReady ? dollars(loan.amount) : DASH} />
          <small className="calc-summary-caption">{loan.mode === "hfe" ? "Based on your HFE stated loan" : "Based on the income and age estimate"}</small>
          <Row label="75% loan-to-value cap" value={priceReady ? dollars(result.ltvCap) : DASH} />
          <Row label="Loan available (lower of both)" value={value(result.loanAvailable)} strong />
          <Row label="Owner 1 CPF OA" amount={result.cpf1} deduction />
          <Row label="Owner 2 CPF OA" amount={result.cpf2} deduction />
          <Row label="Housing grant" amount={result.grant} deduction />
          {!isBto && <Row label="Proximity Housing Grant" amount={result.proximity} deduction />}
          <Row label="Funding gap before cash-only restrictions" value={value(result.rawGap)} />
          {ready && result.rawGap < 0 && <p className="calc-success">Excess funds: {dollars(-result.rawGap)}. Applied to reduce the loan where possible.</p>}
          <Result label="Cash required for property" amount={ready ? result.purchaseCash : null} description="Includes cash over valuation if applicable." />
          <Result label="HDB loan required" amount={ready ? result.loanRequired : null} muted description={ready ? `Loan reduced by ${dollars(result.excessLoanReduction)}` : "After applying available CPF and grants"} />
          {ready && result.unusedFunds > 0 && <Row label="Unused CPF/grant funds (estimate)" amount={result.unusedFunds} />}
          <div className="calc-payment">
            <span>Estimated monthly repayment</span>
            <strong>{ready ? dollars(result.monthly) : DASH}</strong>
            <small>{ready ? (result.loanRequired > 0 ? `${loan.years} years · ${rateLabel(loan.rate)} p.a.` : "No housing loan required") : "Loan term and interest rate"}</small>
          </div>
          <div className="calc-fees">
            <h4>Additional estimated cash fees</h4>
            <Row label={isBto ? "BTO application" : "Resale submission"} amount={result.submissionFee} />
            {!isBto && <Row label="Valuation / Request for Value" amount={result.valuationFee} />}
            <Row label="Lawyer fee (estimate)" amount={LAWYER_FEE} />
            <Row label="Total listed fees" amount={result.totalFees} strong />
          </div>
          <Result label="Estimated cash required incl. listed fees" amount={ready ? result.cashIncludingFees : null} />
          {loan.leaseWarning && <p className="calc-alert">The remaining lease may not cover the youngest applicant to age 95. HDB may reduce the loan-to-value limit and CPF usage.</p>}
          <p className="calc-caveat">Planning estimate only, not an HFE approval. The 75% ceiling uses the lower of price and valuation for resale. Income-based eligibility uses the 30% MSR, a minimum assessment rate of 3%, and estimated tenure capped at 25 years. Actual eligibility, approved loan, CPF usage, grants and any mandatory cash payment depend on HDB assessment. CPF/grants are assumed usable and already net of any funds retained. Excludes stamp duties, agent fees, other costs and cash-flow timing for OTP/booking deposits (which count towards the price).</p>
          <a className="calc-source" href="https://www.hdb.gov.sg/buying-a-flat/flat-grant-and-loan-eligibility/housing-loan/housing-loan-from-hdb" target="_blank" rel="noreferrer">HDB housing loan rules</a>
        </aside>
      </div>
      {isBto ? <BtoTimeline data={{ ...result, ready }} flatType={values.hdbType} /> : <ResaleTimeline selling={false} submissionFee={feeForType(values.hdbType)} />}
    </>
  );
}

export default function Projects() {
  const [mode, setMode] = useState("sell-hdb");
  const [sale, updateSale] = useFields(INITIAL_SALE);
  const [resale, updateResale] = useFields(INITIAL_PURCHASE);
  const [bto, updateBto] = useFields(INITIAL_PURCHASE);
  return (
    <section id="projects" className="section projects-section">
      <div className="financial-page">
        <div className="financial-header">
          <h2>Financial Calculation</h2>
          <p>Choose your property transaction to calculate your finances and view the process timeline.</p>
        </div>
        <div className="calc-picker">
          <label htmlFor="transaction-type">What are you planning to do?</label>
          <select id="transaction-type" value={mode} onChange={e => setMode(e.target.value)}>
            {MODES.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </div>
        {mode === "sell-hdb" && <SellHdb values={sale} update={updateSale} />}
        {mode === "buy-resale" && <PurchaseHdb values={resale} update={updateResale} isBto={false} />}
        {mode === "buy-bto" && <PurchaseHdb values={bto} update={updateBto} isBto />}
        {(mode === "sell-condo" || mode === "buy-condo") && (
          <div className="calc-empty">
            <h3>{mode === "sell-condo" ? "Selling Condo" : "Buying Condo"}</h3>
            <p>This calculator is not available yet. Please choose one of the HDB options above.</p>
          </div>
        )}
      </div>
    </section>
  );
}
