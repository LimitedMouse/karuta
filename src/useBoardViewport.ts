import { useLayoutEffect, useRef } from "react";

export function useBoardViewport(active: boolean, layoutKey: string) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const board = ref.current;
    if (!board || !active) return;
    const measure = () => {
      const available = Math.max(200, window.innerHeight - board.getBoundingClientRect().top - window.scrollY - 16);
      board.style.setProperty("--available-board-height", `${available}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(board.closest('main')!);
    window.addEventListener('resize', measure);
    return () => { observer.disconnect(); window.removeEventListener('resize', measure); };
  }, [active, layoutKey]);
  return ref;
}
