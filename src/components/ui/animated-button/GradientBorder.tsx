import { type CSSProperties, type ReactNode, useEffect, useRef } from "react";
import "./gradientBorder.css";

const START_ANGLE = 135;
const SECONDS_PER_TURN = 6;

type Props = {
  /** The gradient's colour stops. */
  colors: string[];
  /** Solid colour painted under the gradient, which then acts as a highlight layer. */
  backgroundColor?: string;
  innerStyle?: CSSProperties;
  children: ReactNode;
};

function shortestDelta(from: number, to: number) {
  return (((to - from) % 360) + 540) % 360 - 180;
}

/** A 1px pill-shaped ring whose gradient turns by itself and follows the cursor. */
export function GradientBorder({ colors, backgroundColor, innerStyle, children }: Props) {
  const outerRef = useRef<HTMLDivElement>(null);
  const targetRef = useRef(START_ANGLE);
  const currentRef = useRef(START_ANGLE);
  const rafRef = useRef(0);

  // The angle moves on every animation frame. It's written straight to the
  // element, not to React state: a state update each frame would re-render 60
  // times a second and keep interrupting slower renders, such as a part of the
  // page that loads on demand, so they never finished (#205).
  const writeAngle = (angle: number) => {
    outerRef.current?.style.setProperty("--gb-angle", `${angle}deg`);
  };

  // Spins when idle, tracks the cursor when it moves, and goes back to spinning after 2s
  useEffect(() => {
    let tracking = false;
    let baseAngle = currentRef.current;
    let lastTime = 0;
    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    let trackingDuration = 0;

    const stopTracking = () => {
      tracking = false;
      baseAngle = currentRef.current;
    };
    const resetIdle = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(stopTracking, 2000);
    };
    const onMove = (e: MouseEvent) => {
      const el = outerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const dx = e.clientX - (rect.left + rect.width / 2);
      const dy = e.clientY - (rect.top + rect.height / 2);
      targetRef.current = Math.atan2(dy, dx) * (180 / Math.PI) + 90;
      tracking = true;
      resetIdle();
    };
    const onDocLeave = () => {
      if (idleTimer) clearTimeout(idleTimer);
      stopTracking();
    };
    const tick = (time: DOMHighResTimeStamp) => {
      const dt = lastTime > 0 ? (time - lastTime) / 1000 : 0;
      lastTime = time;
      if (tracking) {
        trackingDuration += dt;
        const lerpFactor = Math.min(1, trackingDuration / 0.4) * 0.12;
        const delta = shortestDelta(currentRef.current, targetRef.current);
        if (Math.abs(delta) > 0.05) currentRef.current += delta * lerpFactor;
      } else {
        trackingDuration = 0;
        baseAngle = (baseAngle + (360 / SECONDS_PER_TURN) * dt) % 360;
        const delta = shortestDelta(currentRef.current, baseAngle);
        currentRef.current += delta * 0.08;
      }
      writeAngle(currentRef.current);
      rafRef.current = requestAnimationFrame(tick);
    };
    window.addEventListener("mousemove", onMove);
    document.addEventListener("mouseleave", onDocLeave);
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      window.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseleave", onDocLeave);
      cancelAnimationFrame(rafRef.current);
      if (idleTimer) clearTimeout(idleTimer);
    };
  }, []);

  const gradient = `linear-gradient(var(--gb-angle), ${colors.join(", ")})`;
  const outerStyle: CSSProperties & Record<string, string | number> = {
    borderRadius: 9999,
    background: backgroundColor ? `${gradient}, ${backgroundColor}` : gradient,
    // Only the start: from then on the animation frames set it, and React leaves
    // it alone because this value doesn't change between renders.
    "--gb-angle": `${START_ANGLE}deg`,
  };

  return (
    <div ref={outerRef} style={outerStyle} className="p-px">
      <div style={{ borderRadius: 9998, background: "var(--color-blue-foreground)", ...innerStyle }}>
        {children}
      </div>
    </div>
  );
}
