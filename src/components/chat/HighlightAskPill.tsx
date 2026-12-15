import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useEma } from "../../lib/useEma";

interface PillState {
  text: string;
  x: number;
  y: number;
}

const MIN_SELECTION_LENGTH = 3;
const MAX_SELECTION_LENGTH = 2000;
const HORIZONTAL_PADDING = 80;

export default function HighlightAskPill({
  containerRef,
}: {
  containerRef: React.RefObject<HTMLElement | null>;
}) {
  const { openWithQuote } = useEma();
  const [pill, setPill] = useState<PillState | null>(null);

  const readSelection = useCallback(() => {
    const container = containerRef.current;
    const selection = window.getSelection();

    if (!container || !selection || selection.rangeCount === 0 || selection.isCollapsed) {
      setPill(null);
      return;
    }

    const rawText = selection.toString().replace(/\s+/g, " ").trim();
    if (rawText.length < MIN_SELECTION_LENGTH) {
      setPill(null);
      return;
    }

    const range = selection.getRangeAt(0);
    const anchorNode = selection.anchorNode;
    const focusNode = selection.focusNode;

    // Only show the pill when the selection originates inside the article container.
    if (
      !anchorNode ||
      !focusNode ||
      !container.contains(anchorNode) ||
      !container.contains(focusNode)
    ) {
      setPill(null);
      return;
    }

    const rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      setPill(null);
      return;
    }

    if (rect.bottom < 0 || rect.top > window.innerHeight) {
      setPill(null);
      return;
    }

    const clampedX = Math.min(
      Math.max(rect.left + rect.width / 2, HORIZONTAL_PADDING),
      window.innerWidth - HORIZONTAL_PADDING
    );
    const placeAbove = rect.bottom + 54 > window.innerHeight;
    const y = placeAbove ? Math.max(12, rect.top - 46) : rect.bottom + 8;

    setPill({
      text: rawText.slice(0, MAX_SELECTION_LENGTH),
      x: clampedX,
      y,
    });
  }, [containerRef]);

  useEffect(() => {
    let timer: number | null = null;

    const scheduleRead = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(readSelection, 15);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPill(null);
      }
    };

    const handleSelectionChange = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.toString().trim()) {
        setPill(null);
      }
    };

    document.addEventListener("mouseup", scheduleRead);
    document.addEventListener("keyup", scheduleRead);
    document.addEventListener("touchend", scheduleRead, { passive: true });
    document.addEventListener("selectionchange", handleSelectionChange);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("scroll", readSelection, { passive: true });
    window.addEventListener("resize", readSelection);

    return () => {
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener("mouseup", scheduleRead);
      document.removeEventListener("keyup", scheduleRead);
      document.removeEventListener("touchend", scheduleRead);
      document.removeEventListener("selectionchange", handleSelectionChange);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("scroll", readSelection);
      window.removeEventListener("resize", readSelection);
    };
  }, [readSelection]);

  const handleAskClick = () => {
    if (!pill) return;
    openWithQuote(pill.text);
    window.getSelection()?.removeAllRanges();
    setPill(null);
  };

  return (
    <AnimatePresence>
      {pill && (
        <div
          key="highlight-ask-ema-anchor"
          style={{ left: pill.x, top: pill.y }}
          className="fixed z-40 -translate-x-1/2"
        >
          <motion.button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleAskClick}
            initial={{ opacity: 0, y: -4, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.96 }}
            transition={{ duration: 0.14, ease: "easeOut" }}
            className="inline-flex cursor-pointer items-center gap-2 whitespace-nowrap rounded-full bg-white px-4 py-2 text-sm font-medium text-[#0B0F1A] shadow-lg shadow-slate-900/15 ring-1 ring-slate-200/90 transition-colors hover:bg-slate-50"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              className="h-4 w-4 text-slate-700"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={1.9}
                d="M6 5v9a1 1 0 001 1h12M15 11l4 4-4 4"
              />
            </svg>
            <span>Ask Ema</span>
          </motion.button>
        </div>
      )}
    </AnimatePresence>
  );
}
