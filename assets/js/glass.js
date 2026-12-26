(() => {
  const doc = document;
  const root = doc.documentElement;
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const header = doc.querySelector(".site-header");
  const progressBar = doc.querySelector(".scroll-progress span");

  // Sticky header state + lightweight reading progress
  let scrollTick = false;
  const syncScrollUi = () => {
    if (header) {
      header.classList.toggle("is-scrolled", window.scrollY > 12);
    }
    if (progressBar) {
      const scrollable = root.scrollHeight - window.innerHeight;
      const ratio = scrollable > 0 ? Math.min(1, Math.max(0, window.scrollY / scrollable)) : 0;
      progressBar.style.transform = `scaleX(${ratio})`;
    }
    scrollTick = false;
  };
  const onScroll = () => {
    if (scrollTick) return;
    scrollTick = true;
    window.requestAnimationFrame(syncScrollUi);
  };
  if (header || progressBar) {
    syncScrollUi();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
  }

  // Theme toggle (light / dark)
  const themeToggle = doc.querySelector("[data-theme-toggle]");
  const themeColorMeta = doc.querySelector('meta[name="theme-color"]');
  const THEME_COLORS = { light: "#eef1fb", dark: "#06070f" };
  const currentTheme = () => (root.getAttribute("data-theme") === "light" ? "light" : "dark");

  const syncThemeUi = () => {
    const theme = currentTheme();
    if (themeColorMeta) {
      themeColorMeta.setAttribute("content", THEME_COLORS[theme]);
    }
    if (themeToggle) {
      const label = theme === "light" ? "Ganti ke mode gelap" : "Ganti ke mode terang";
      themeToggle.setAttribute("aria-label", label);
      themeToggle.setAttribute("title", label);
      themeToggle.setAttribute("aria-pressed", theme === "light" ? "true" : "false");
    }
  };

  const applyTheme = (theme, persist) => {
    root.setAttribute("data-theme", theme);
    if (persist) {
      try {
        window.localStorage.setItem("theme", theme);
      } catch (_) {
        /* localStorage can be unavailable in private contexts */
      }
    }
    syncThemeUi();
  };

  syncThemeUi();

  if (themeToggle) {
    themeToggle.addEventListener("click", () => {
      applyTheme(currentTheme() === "light" ? "dark" : "light", true);
    });
  }

  // Follow the system preference until the visitor picks a theme manually
  const schemeQuery = window.matchMedia("(prefers-color-scheme: light)");
  const onSchemeChange = (event) => {
    let stored = null;
    try {
      stored = window.localStorage.getItem("theme");
    } catch (_) {
      stored = null;
    }
    if (stored !== "light" && stored !== "dark") {
      applyTheme(event.matches ? "light" : "dark", false);
    }
  };
  if (typeof schemeQuery.addEventListener === "function") {
    schemeQuery.addEventListener("change", onSchemeChange);
  } else if (typeof schemeQuery.addListener === "function") {
    schemeQuery.addListener(onSchemeChange);
  }

  // Copy the RSS feed URL from the /rss.html page
  doc.querySelectorAll("[data-copy-feed]").forEach((button) => {
    const label = button.querySelector("[data-copy-label]");
    const originalLabel = button.dataset.label || (label ? label.textContent : "Salin URL");
    let resetTimer;

    button.addEventListener("click", async () => {
      const url = button.getAttribute("data-copy-feed") || "";
      let copied = false;

      try {
        if (navigator.clipboard && window.isSecureContext) {
          await navigator.clipboard.writeText(url);
          copied = true;
        }
      } catch (_) {
        copied = false;
      }

      if (!copied) {
        const field = doc.createElement("textarea");
        field.value = url;
        field.setAttribute("readonly", "");
        field.style.position = "fixed";
        field.style.top = "-1000px";
        field.style.opacity = "0";
        doc.body.appendChild(field);
        field.select();
        try {
          copied = doc.execCommand("copy");
        } catch (_) {
          copied = false;
        }
        doc.body.removeChild(field);
      }

      if (label) {
        label.textContent = copied ? "Tersalin!" : "Salin manual";
      }
      button.classList.toggle("is-copied", copied);

      window.clearTimeout(resetTimer);
      resetTimer = window.setTimeout(() => {
        if (label) {
          label.textContent = originalLabel;
        }
        button.classList.remove("is-copied");
      }, 2200);
    });
  });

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

  // GSAP + IntersectionObserver: reveal below-the-fold blocks on scroll
  const initMotion = () => {
    const gsap = window.gsap;
    if (!gsap) return false;

    const revealEls = Array.from(doc.querySelectorAll("[data-reveal]"));

    if (
      !revealEls.length ||
      !("IntersectionObserver" in window) ||
      typeof gsap.to !== "function"
    ) {
      root.classList.remove("has-motion");
      root.classList.add("motion-ready");
      return true;
    }

    gsap.set(revealEls, { opacity: 0, y: 26, willChange: "transform, opacity" });
    // Hand visibility control from CSS to GSAP inline styles.
    root.classList.remove("has-motion");
    root.classList.add("motion-ready");

    const observer = new IntersectionObserver(
      (entries, io) => {
        const visible = entries.filter((entry) => entry.isIntersecting).map((entry) => entry.target);
        if (!visible.length) return;
        visible.forEach((element) => io.unobserve(element));
        gsap.to(visible, {
          opacity: 1,
          y: 0,
          duration: 0.7,
          ease: "power3.out",
          stagger: visible.length > 1 ? 0.08 : 0,
          overwrite: true,
          clearProps: "transform,opacity,willChange",
        });
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.08 }
    );

    revealEls.forEach((element) => observer.observe(element));
    return true;
  };

  if (!reduceMotion && root.classList.contains("has-motion")) {
    try {
      if (!initMotion()) {
        root.classList.remove("has-motion");
      }
    } catch (_) {
      // Never leave content hidden if an animation fails to initialise.
      root.classList.remove("has-motion");
      doc.querySelectorAll("[data-reveal]").forEach((element) => element.removeAttribute("style"));
    }
  } else {
    root.classList.remove("has-motion");
  }
})();
