import React, { useEffect, useRef, useState } from "react";
import { gsap } from "gsap";
import "./LoadingAnimation.css";

const landscapeMoon = `${process.env.PUBLIC_URL}/images/landscapeMoon.png`;
const portraitMoon = `${process.env.PUBLIC_URL}/images/portraitMoon.png`;

const DISPLAY_DURATION = 5000;

const LoadingAnimation = ({ onLoadingComplete }) => {

    const [isVisible, setIsVisible] = useState(true);

    const overlayRef = useRef(null);
    const contentRef = useRef(null);

    useEffect(() => {

        const ctx = gsap.context(() => {

            // Background fade-in
            gsap.fromTo(
                overlayRef.current,
                {
                    opacity: 0
                },
                {
                    opacity: 1,
                    duration: 1
                }
            );

            // Loading indicator animation
            gsap.fromTo(
                contentRef.current.children,
                {
                    opacity: 0,
                    y: 35
                },
                {
                    opacity: 1,
                    y: 0,
                    stagger: 0.22,
                    duration: 1,
                    delay: 0.4,
                    ease: "power3.out"
                }
            );

        }, overlayRef);

        // Fade out after display duration
        const timer = setTimeout(() => {

            ctx.add(() => {

                gsap.to(overlayRef.current, {
                    opacity: 0,
                    duration: 1.2,

                    onComplete: () => {

                        setIsVisible(false);

                        if (onLoadingComplete) {
                            onLoadingComplete();
                        }

                    }
                });

            });

        }, DISPLAY_DURATION);

        return () => {

            clearTimeout(timer);
            ctx.revert();

        };

    }, [onLoadingComplete]);

    if (!isVisible) {
        return null;
    }

    return (

        <div
            ref={overlayRef}
            className="mid-autumn-loading"
            style={{
                "--desktop-background": `url(${landscapeMoon})`,
                "--mobile-background": `url(${portraitMoon})`,
            }}
        >

            {/* Background */}
            <div className="mid-autumn-loading__background" />
            <div className="mid-autumn-loading__shade" />
            <div className="mid-autumn-loading__stars" />

            {/* Loading Indicator */}
            <main
                ref={contentRef}
                className="mid-autumn-content"
            >
                <div
                    className="loading-indicator"
                    aria-hidden="true"
                >
                    <span></span>
                    <span></span>
                    <span></span>
                </div>
            </main>

        </div>

    );

};

export default LoadingAnimation;