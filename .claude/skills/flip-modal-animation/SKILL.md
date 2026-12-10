---
name: flip-modal-animation
description: >-
  Production-grade guide and reference implementation for zero-flash, interruptible FLIP (First, Last, Invert, Play) modal dialog animations in React. Features dual WAAPI/CSS engines, mathematical transformation models, seamless mid-air reversal, backdrop blur veils, focus traps, and scroll locking.
---

# FLIP Modal Animation Engine

## Overview

A production-grade, battle-tested modal animation architecture based on the **FLIP (First, Last, Invert, Play)** methodology. It seamlessly morphs any button or interactive element into a centered dialog and back, featuring:

- **Zero-Flash Mounting (autoOpen)**: Guarantees the very first DOM commit paints the modal matching the trigger button's exact coordinates and scale, completely eliminating the 1-frame center-screen flash.
- **Mid-Air Interruption & Reversal**: Dynamically captures live getComputedStyle in mid-flight and calculates smooth reverse trajectories without visual snapping, jumps, or animation restarts.
- **Dual Animation Engine**: Primary Web Animations API (WAAPI) for GPU hardware acceleration with automatic graceful degradation to 
equestAnimationFrame + CSS transitions for older runtimes or headless environments (e.g., jsdom).
- **Asymmetric Backdrop Veil**: Blurs and darkens the background at an accelerated speed (12% of open duration) to hide layout shifts before the panel settles, then fades out smoothly alongside the closing modal.
- **Strict Interaction & A11y Guardrails**: Pointer events isolation during close phases, recursive reference-counted body scroll locking, bidirectional focus trapping with scroll restoration, and keyboard Escape listeners.
