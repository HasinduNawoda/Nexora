import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import EmaMascot from "./EmaMascot";
import MarkdownText from "./MarkdownText";
import { sendChatMessage } from "../../lib/chatApi";
import { useEma } from "../../lib/useEma";
import type { ChatMessage, ChatSource } from "../../types";

const DEFAULT_POS = { x: 24, y: 96 };
const VIEWPORT_PADDING = 12;

function getPanelDimensions(expanded: boolean) {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;

  if (expanded) {
    return {
      width: Math.min(vw * 0.94, 1040),
      height: Math.min(vh * 0.88, vh - VIEWPORT_PADDING * 2),
    };
  }
  return {
    width: Math.min(vw * 0.92, 680),
    height: Math.min(720, vh - 100),
  };
}

function clampPosition(x: number, y: number, expanded: boolean) {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const { width, height } = getPanelDimensions(expanded);

  const maxX = Math.max(VIEWPORT_PADDING, vw - width - VIEWPORT_PADDING);
  const maxY = Math.max(VIEWPORT_PADDING, vh - height - VIEWPORT_PADDING);

  return {
    x: Math.min(Math.max(x, VIEWPORT_PADDING), maxX),
    y: Math.min(Math.max(y, VIEWPORT_PADDING), maxY),
  };
}

function truncateText(text: string, maxLen: number): string {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen)}…`;
}

export default function EmaChatWidget() {
  const location = useLocation();
  const isAdminRoute = location.pathname.startsWith("/admin");

  const {
    isOpen,
    toggleChat,
    closeChat,
    activeArticle,
    attachedQuote,
    setAttachedQuote,
    messages,
    setMessages,
    resetConversation,
  } = useEma();

  const [isExpanded, setIsExpanded] = useState(false);
  const [position, setPosition] = useState(() => clampPosition(DEFAULT_POS.x, DEFAULT_POS.y, false));
  const [isDragging, setIsDragging] = useState(false);
  const [input, setInput] = useState("");
  const [isSending, setIsSending] = useState(false);

  const dragStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const sessionGenerationRef = useRef(0);

  const handleResetConversation = useCallback(() => {
    sessionGenerationRef.current += 1;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setIsSending(false);
    resetConversation();
  }, [resetConversation]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const resetPosition = useCallback(() => {
    setPosition(clampPosition(DEFAULT_POS.x, DEFAULT_POS.y, isExpanded));
  }, [isExpanded]);

  // Clamp position when window resizes or expanded state toggles.
  useEffect(() => {
    setPosition((prev) => clampPosition(prev.x, prev.y, isExpanded));
  }, [isExpanded]);

  useEffect(() => {
    const onResize = () => {
      setPosition((prev) => clampPosition(prev.x, prev.y, isExpanded));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [isExpanded]);

  // Focus input when opening or attaching a highlighted quote.
  useEffect(() => {
    if (!isOpen) return;
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 150);
    return () => window.clearTimeout(timer);
  }, [isOpen, attachedQuote]);

  // Auto-scroll to latest message.
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isSending, isOpen]);

  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, input, a, [data-no-drag='true']")) {
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: position.x,
      originY: position.y,
    };
    setIsDragging(true);
  };

  const handleHeaderPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const nextX = drag.originX + (e.clientX - drag.startX);
    const nextY = drag.originY + (e.clientY - drag.startY);
    setPosition(clampPosition(nextX, nextY, isExpanded));
  };

  const handleHeaderPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragStateRef.current = null;
    setIsDragging(false);
  };

  const sendMessage = useCallback(
    async (rawText: string, explicitQuote?: string) => {
      const trimmed = rawText.trim();
      if (!trimmed || isSending) return;

      const quoteToSend = explicitQuote ?? attachedQuote ?? undefined;
      const historyPayload = messages
        .filter((m) => !m.isError)
        .slice(-10)
        .map((m) => ({ role: m.role, text: m.text }));

      const userMsg: ChatMessage = {
        id: crypto.randomUUID(),
        role: "user",
        text: trimmed,
        highlightedText: quoteToSend,
      };

      setMessages((prev) => [...prev, userMsg]);
      setInput("");
      setAttachedQuote(null);
      setIsSending(true);

      const requestGen = sessionGenerationRef.current;
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      try {
        const res = await sendChatMessage(
          {
            message: trimmed,
            articleSlug: activeArticle?.slug,
            highlightedText: quoteToSend,
            history: historyPayload,
          },
          controller.signal
        );

        if (sessionGenerationRef.current !== requestGen) return;

        const assistantMsg: ChatMessage = {
          id: crypto.randomUUID(),
          role: "assistant",
          text: res.reply,
          sources: res.sources,
        };
        setMessages((prev) => [...prev, assistantMsg]);
      } catch (err) {
        if (controller.signal.aborted || sessionGenerationRef.current !== requestGen) {
          return;
        }
        const errText =
          err instanceof Error && err.message
            ? err.message
            : "I am having trouble connecting right now. Please try asking your question again.";
        setMessages((prev) => [
          ...prev,
          {
            id: crypto.randomUUID(),
            role: "assistant",
            text: errText,
            isError: true,
          },
        ]);
      } finally {
        if (sessionGenerationRef.current === requestGen) {
          setIsSending(false);
        }
      }
    },
    [activeArticle?.slug, attachedQuote, isSending, messages, setAttachedQuote, setMessages]
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendMessage(input);
  };

  if (isAdminRoute) {
    return null;
  }

  const greetingText = activeArticle
    ? `Hi! I'm Ema, your AI & tech reading assistant. Ask me anything about "${activeArticle.title}", other Nexora stories, or any topic beyond.`
    : "Hi! I'm Ema, your AI & tech news assistant. Ask me about Nexora's articles or any AI & technology question — I'll cite where every answer comes from.";

  const subtitleText = attachedQuote
    ? `Attached: "${truncateText(attachedQuote, 42)}"`
    : activeArticle
      ? `Reading: ${truncateText(activeArticle.title, 44)}`
      : "Ready for queries";

  const quickSuggestions = activeArticle
    ? ["Summarize this article", "Why does this matter in AI/tech?", "What are the key takeaways?"]
    : ["What's trending in AI right now?", "Summarize recent Nexora stories", "Explain multimodal AI agents"];

  return (
    <>
      {/* Bottom-left floating mascot trigger */}
      <motion.button
        type="button"
        onClick={toggleChat}
        aria-label={isOpen ? "Close Ema AI assistant" : "Open Ema AI assistant"}
        aria-expanded={isOpen}
        whileHover={{ scale: 1.08 }}
        whileTap={{ scale: 0.92 }}
        className="fixed bottom-6 left-6 z-40 cursor-pointer border-0 bg-transparent p-0 focus:outline-none"
      >
        <EmaMascot size={76} isOpen={isOpen} trackCursor={!isOpen} />
      </motion.button>

      {/* Draggable, resizable floating chat window */}
      <AnimatePresence>
        {isOpen && (
          <motion.section
            key="ema-chat-window"
            aria-label="Ema AI Assistant"
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            style={{ left: position.x, top: position.y }}
            className={`fixed z-50 flex flex-col overflow-hidden rounded-2xl border border-slate-700/70 bg-[#0A111E] text-slate-100 shadow-2xl shadow-black/60 transition-[width,height] duration-200 ${
              isExpanded
                ? "h-[88vh] w-[min(94vw,1040px)]"
                : "h-[min(720px,calc(100vh-100px))] w-[min(92vw,680px)]"
            } ${isDragging ? "select-none ring-2 ring-teal-400/70" : ""}`}
          >
            {/* Draggable Header */}
            <div
              onPointerDown={handleHeaderPointerDown}
              onPointerMove={handleHeaderPointerMove}
              onPointerUp={handleHeaderPointerUp}
              onPointerCancel={handleHeaderPointerUp}
              onDoubleClick={resetPosition}
              title="Drag to move • Double-click to reset position"
              className={`flex items-center justify-between gap-3 border-b border-slate-800/90 bg-[#0D1627] px-4 py-2.5 ${
                isDragging ? "cursor-grabbing" : "cursor-grab"
              }`}
            >
              {/* Left: Mini mascot + Name + Badge + Status */}
              <div className="flex min-w-0 items-center gap-3">
                <div className="shrink-0">
                  <EmaMascot size={46} isOpen={true} />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-display text-sm font-bold tracking-tight text-white">Ema</span>
                    <span className="rounded-md border border-teal-500/30 bg-teal-500/15 px-1.5 py-0.5 text-[11px] font-medium text-teal-300">
                      AI Assist
                    </span>
                  </div>
                  <p className="truncate text-xs text-slate-400">{subtitleText}</p>
                </div>
              </div>

              {/* Center: Subtle 6-dot horizontal grip */}
              <div className="hidden sm:flex items-center justify-center text-slate-500" aria-hidden="true">
                <svg width="20" height="12" viewBox="0 0 20 12" fill="currentColor">
                  <circle cx="4" cy="3" r="1.4" />
                  <circle cx="10" cy="3" r="1.4" />
                  <circle cx="16" cy="3" r="1.4" />
                  <circle cx="4" cy="9" r="1.4" />
                  <circle cx="10" cy="9" r="1.4" />
                  <circle cx="16" cy="9" r="1.4" />
                </svg>
              </div>

              {/* Right: Reset position, Expand/Collapse, Close */}
              <div className="flex shrink-0 items-center gap-1" data-no-drag="true">
                <button
                  type="button"
                  onClick={resetPosition}
                  title="Reset window position"
                  aria-label="Reset window position"
                  className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-800 hover:text-white"
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" className="h-4 w-4">
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={1.9}
                      d="M4 12a8 8 0 0114.93-4M20 4v4h-4M20 12a8 8 0 01-14.93 4M4 20v-4h4"
                    />
                  </svg>
                </button>
                <button
                  type="button"
                  onClick={() => setIsExpanded((prev) => !prev)}
                  title={isExpanded ? "Restore size" : "Expand window"}
                  aria-label={isExpanded ? "Restore size" : "Expand window"}
                  className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-800 hover:text-white"
                >
                  {isExpanded ? (
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" className="h-4 w-4">
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={1.9}
                        d="M9 4v5H4M15 20v-5h5M20 9h-5V4M4 15h5v5"
                      />
                    </svg>
                  ) : (
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" className="h-4 w-4">
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={1.9}
                        d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"
                      />
                    </svg>
                  )}
                </button>
                <button
                  type="button"
                  onClick={closeChat}
                  title="Close"
                  aria-label="Close Ema chat"
                  className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-800 hover:text-white"
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" className="h-4 w-4">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.9} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
            </div>

            {/* Message List */}
            <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-5">
              {/* Greeting bubble */}
              <div className="max-w-[88%] rounded-2xl border border-slate-700/60 bg-[#172133] px-4 py-3 text-sm leading-relaxed text-slate-200">
                {greetingText}
              </div>

              {/* Starter chips when session is empty */}
              {messages.length === 0 && (
                <div className="flex flex-wrap gap-2">
                  {quickSuggestions.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => void sendMessage(prompt)}
                      className="rounded-full border border-slate-700/80 bg-[#111A2B] px-3 py-1.5 text-xs text-slate-300 transition-colors hover:border-teal-500/50 hover:text-teal-200"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              )}

              {/* Session messages */}
              {messages.map((msg) =>
                msg.role === "user" ? (
                  <div key={msg.id} className="flex justify-end">
                    <div className="max-w-[85%] space-y-1.5 rounded-2xl bg-[#0D9488] px-4 py-2.5 text-sm text-white shadow-sm">
                      {msg.highlightedText && (
                        <div className="rounded-lg border border-white/20 bg-black/20 px-2.5 py-1.5 text-xs italic text-teal-50">
                          “{truncateText(msg.highlightedText, 180)}”
                        </div>
                      )}
                      <p className="whitespace-pre-wrap leading-relaxed">{msg.text}</p>
                    </div>
                  </div>
                ) : (
                  <div key={msg.id} className="flex justify-start">
                    <div
                      className={`max-w-[90%] rounded-2xl border px-4 py-3 ${
                        msg.isError
                          ? "border-rose-500/40 bg-rose-950/35 text-rose-200"
                          : "border-slate-700/60 bg-[#172133] text-slate-200"
                      }`}
                    >
                      {msg.isError ? (
                        <p className="text-sm leading-relaxed">{msg.text}</p>
                      ) : (
                        <MarkdownText text={msg.text} />
                      )}

                      {msg.sources && msg.sources.length > 0 && (
                        <SourceList sources={msg.sources} />
                      )}
                    </div>
                  </div>
                )
              )}

              {/* Typing indicator */}
              {isSending && (
                <div className="flex justify-start">
                  <div className="inline-flex items-center gap-1.5 rounded-2xl border border-slate-700/60 bg-[#172133] px-4 py-3 text-xs text-slate-400">
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-teal-400 [animation-delay:-0.2s]" />
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-teal-400 [animation-delay:-0.1s]" />
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-teal-400" />
                    <span className="ml-1.5">Ema is thinking…</span>
                  </div>
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>

            {/* Attached Quote Bar + Quick Action Chips */}
            {attachedQuote && (
              <div className="border-t border-slate-800 bg-[#0E1829] px-4 py-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1 border-l-2 border-teal-400 pl-2.5">
                    <p className="text-[11px] font-medium uppercase tracking-wider text-teal-300">
                      Highlighted excerpt
                    </p>
                    <p className="line-clamp-2 text-xs text-slate-300">“{attachedQuote}”</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAttachedQuote(null)}
                    aria-label="Remove highlighted excerpt"
                    className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" className="h-3.5 w-3.5">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={isSending}
                    onClick={() => void sendMessage("Explain this clearly in simple terms.", attachedQuote)}
                    className="rounded-full border border-teal-500/40 bg-teal-500/15 px-3 py-1 text-xs font-medium text-teal-200 transition-colors hover:bg-teal-500/25 disabled:opacity-50"
                  >
                    Explain
                  </button>
                  <button
                    type="button"
                    disabled={isSending}
                    onClick={() =>
                      void sendMessage(
                        "Verify this and search the web for additional context and sources.",
                        attachedQuote
                      )
                    }
                    className="rounded-full border border-sky-500/40 bg-sky-500/15 px-3 py-1 text-xs font-medium text-sky-200 transition-colors hover:bg-sky-500/25 disabled:opacity-50"
                  >
                    Verify &amp; Search
                  </button>
                </div>
              </div>
            )}

            {/* Input Footer */}
            <form onSubmit={handleSubmit} className="border-t border-slate-800/90 bg-[#0A111E] px-4 py-3">
              <div className="flex items-center gap-2">
                {messages.length > 0 && (
                  <button
                    type="button"
                    onClick={handleResetConversation}
                    title="Clear current session chat"
                    aria-label="Clear current session chat"
                    className="shrink-0 rounded-xl border border-slate-700/80 bg-[#111A2B] px-2.5 py-2.5 text-xs text-slate-400 transition-colors hover:border-slate-600 hover:text-white"
                  >
                    New
                  </button>
                )}
                <input
                  ref={inputRef}
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  maxLength={1500}
                  placeholder={
                    activeArticle
                      ? "Ask Ema about this article or anything else..."
                      : "Ask Ema about AI, tech news, or anything..."
                  }
                  className="min-w-0 flex-1 rounded-xl border border-teal-500/40 bg-[#0F1829] px-3.5 py-2.5 text-sm text-white placeholder-slate-400 outline-none transition-colors focus:border-teal-400"
                />
                <button
                  type="submit"
                  disabled={!input.trim() || isSending}
                  aria-label="Send message"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-teal-500/40 bg-teal-500/20 text-teal-300 transition-colors hover:bg-teal-500/30 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" className="h-4 w-4">
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M5 12h14M13 5l7 7-7 7"
                    />
                  </svg>
                </button>
              </div>
            </form>
          </motion.section>
        )}
      </AnimatePresence>
    </>
  );
}

function SourceList({ sources }: { sources: ChatSource[] }) {
  return (
    <div className="mt-3 border-t border-slate-700/60 pt-2.5">
      <p className="mb-1.5 font-mono text-[10px] uppercase tracking-wider text-slate-400">Sources</p>
      <div className="flex flex-wrap gap-1.5">
        {sources.map((src, idx) => {
          const badge =
            src.type === "CURRENT_ARTICLE"
              ? { label: "This article", cls: "bg-teal-500/15 text-teal-300 border-teal-500/30" }
              : src.type === "NEXORA_ARTICLE"
                ? { label: "Nexora", cls: "bg-indigo-500/15 text-indigo-300 border-indigo-500/30" }
                : { label: "Web", cls: "bg-sky-500/15 text-sky-300 border-sky-500/30" };

          const content = (
            <>
              <span className="font-semibold">{badge.label}:</span>
              <span className="max-w-[210px] truncate">{src.title}</span>
            </>
          );

          if (src.type === "WEB") {
            return (
              <a
                key={`${src.url}-${idx}`}
                href={src.url}
                target="_blank"
                rel="noopener noreferrer"
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] transition-opacity hover:opacity-85 ${badge.cls}`}
              >
                {content}
              </a>
            );
          }

          return (
            <Link
              key={`${src.url}-${idx}`}
              to={src.url}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] transition-opacity hover:opacity-85 ${badge.cls}`}
            >
              {content}
            </Link>
          );
        })}
      </div>
    </div>
  );
}
