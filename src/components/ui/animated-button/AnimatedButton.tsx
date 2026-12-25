import { useRef } from "react";
import { animate, motion, useMotionValue } from "framer-motion";
import { Flashcards } from "@/generated/icons";
import { GradientBorder } from "./GradientBorder";

const OUTER_COLORS = [
  "rgba(192, 235, 254, 1.00) 0%",
  "rgba(192, 235, 254, 0.00) 35%",
  "rgba(192, 235, 254, 0.15) 50%",
  "rgba(192, 235, 254, 1.00) 100%",
];

const INNER_COLORS = [
  "rgba(255, 255, 255, 0.95) 0%",
  "rgba(255, 255, 255, 0.10) 35%",
  "rgba(255, 255, 255, 0.10) 50%",
  "rgba(255, 255, 255, 0.75) 100%",
];

/** The sidebar's "Add" button: a vertical pill with two animated gradient rings. */
export function AnimatedButton({ onClick }: { onClick?: () => void }) {
  // Spring press feedback
  const scale = useMotionValue(1);
  const springRef = useRef<ReturnType<typeof animate> | null>(null);

  const pressDown = () => {
    springRef.current?.stop();
    scale.set(0.95);
  };
  const pressUp = () => {
    springRef.current = animate(scale, 1, { type: "spring", stiffness: 400, damping: 15 });
  };

  return (
    <motion.div
      style={{ scale, display: "inline-flex", boxShadow: "0 8px 16px -4px rgba(10,10,10,0.05)" }}
      className="rounded-full"
    >
      <GradientBorder colors={OUTER_COLORS} backgroundColor="#6aade7" innerStyle={{ overflow: "hidden" }}>
        <GradientBorder colors={INNER_COLORS}>
          <button
            className="group relative overflow-clip flex flex-col items-center justify-center gap-1.5 border-0 bg-transparent cursor-pointer select-none px-2 pt-3 pb-2 text-blue"
            onPointerDown={pressDown}
            onPointerUp={pressUp}
            onPointerLeave={pressUp}
            onClick={onClick}
          >
            <div className="absolute inset-0 bg-white opacity-0 group-hover:opacity-20 transition-opacity pointer-events-none" />
            <span className="relative z-10 text-[10px] leading-none font-bold whitespace-nowrap">Add</span>
            <div className="relative z-10"><Flashcards size={20} /></div>
          </button>
        </GradientBorder>
      </GradientBorder>
    </motion.div>
  );
}
