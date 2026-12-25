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
})();
