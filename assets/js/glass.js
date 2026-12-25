(() => {
  const doc = document;
  const root = doc.documentElement;
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Reading progress bar
  const progressBar = doc.querySelector(".scroll-progress span");
  const header = doc.querySelector(".site-header");

  const updateScrollUi = () => {
    if (progressBar) {
      const scrollable = root.scrollHeight - window.innerHeight;
      const ratio = scrollable > 0 ? Math.min(1, Math.max(0, window.scrollY / scrollable)) : 0;
      progressBar.style.transform = `scaleX(${ratio})`;
    }
    if (header) {
      header.classList.toggle("is-scrolled", window.scrollY > 12);
    }
  };

  if (progressBar || header) {
    let ticking = false;
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(() => {
        updateScrollUi();
        ticking = false;
      });
    };
    updateScrollUi();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
  }

  // Pointer-following spotlight on glass cards
  if (!reduceMotion && window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
    doc.querySelectorAll(".spotlight").forEach((element) => {
      element.addEventListener("pointermove", (event) => {
        const rect = element.getBoundingClientRect();
        element.style.setProperty("--mx", `${event.clientX - rect.left}px`);
        element.style.setProperty("--my", `${event.clientY - rect.top}px`);
      });
    });
  }
})();
