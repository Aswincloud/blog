/* Aswin's Homelab — progressive enhancement.
   Theme is already applied pre-paint by the inline snippet in <head>. */
(function () {
  "use strict";

  var root = document.documentElement;

  /* ---- Theme toggle ------------------------------------------------------ */
  function currentTheme() {
    return root.getAttribute("data-theme") === "light" ? "light" : "dark";
  }

  function setMeta(theme) {
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", theme === "light" ? "#fbfcfe" : "#0b0f16");
  }

  function applyTheme(theme, persist) {
    root.setAttribute("data-theme", theme);
    setMeta(theme);
    var btn = document.querySelector(".theme-toggle");
    if (btn) btn.setAttribute("aria-label", "Switch to " + (theme === "light" ? "dark" : "light") + " theme");
    if (persist) {
      try {
        localStorage.setItem("theme", theme);
      } catch (e) {}
    }
  }

  var toggle = document.querySelector(".theme-toggle");
  if (toggle) {
    applyTheme(currentTheme(), false); // sync aria-label + meta
    toggle.addEventListener("click", function () {
      applyTheme(currentTheme() === "light" ? "dark" : "light", true);
    });
  }

  /* Follow the OS if the user never made an explicit choice. */
  if (window.matchMedia) {
    var mq = window.matchMedia("(prefers-color-scheme: light)");
    var onChange = function (e) {
      var stored = null;
      try {
        stored = localStorage.getItem("theme");
      } catch (err) {}
      if (!stored) applyTheme(e.matches ? "light" : "dark", false);
    };
    if (mq.addEventListener) mq.addEventListener("change", onChange);
    else if (mq.addListener) mq.addListener(onChange);
  }

  /* Keep other open tabs in step: toggling the theme in one tab used to leave
     the rest on the old theme until they were reloaded. `storage` only fires
     in the tabs that did not make the change. */
  window.addEventListener("storage", function (e) {
    if (e.key !== "theme" && e.key !== null) return; // null: storage was cleared
    var theme = e.key === null ? null : e.newValue;
    if (theme !== "light" && theme !== "dark") {
      theme = window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
    }
    applyTheme(theme, false);
  });

  /* ---- Copy code --------------------------------------------------------- */
  var COPY_RESET = 1800;
  document.querySelectorAll(".codeblock__copy").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var block = btn.closest(".codeblock");
      if (!block) return;
      // Read the raw source from <code> (textContent is faithful and doesn't
      // trigger layout); fall back to <pre> if the structure differs.
      var src = block.querySelector("pre code") || block.querySelector("pre");
      if (!src) return;
      var text = src.textContent.replace(/\n$/, "");

      var flash = function (ok) {
        btn.classList.toggle("is-copied", ok);
        var label = btn.querySelector(".label");
        // Remember the idle label once, so rapid clicks can't capture
        // "Copied" as the text to restore.
        if (label && !btn.hasAttribute("data-label")) btn.setAttribute("data-label", label.textContent);
        if (label) label.textContent = ok ? "Copied" : "Copy failed";
        // The button's aria-label hides the visible label from screen
        // readers, so announce the result through a live region instead.
        announce(ok ? "Code copied to clipboard" : "Could not copy code");
        clearTimeout(btn._copyTimer);
        btn._copyTimer = setTimeout(function () {
          btn.classList.remove("is-copied");
          if (label) label.textContent = btn.getAttribute("data-label");
        }, COPY_RESET);
      };
      var done = function () {
        flash(true);
      };
      var failed = function () {
        flash(false);
      };

      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done).catch(function () {
          fallbackCopy(text, done, failed);
        });
      } else {
        fallbackCopy(text, done, failed);
      }
    });
  });

  var live = null;
  function announce(message) {
    if (!live) {
      live = document.createElement("div");
      live.className = "sr-only";
      live.setAttribute("role", "status");
      live.setAttribute("aria-live", "polite");
      document.body.appendChild(live);
    }
    // Clear first so repeating the same message is announced again.
    live.textContent = "";
    setTimeout(function () {
      live.textContent = message;
    }, 50);
  }

  function fallbackCopy(text, done, failed) {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "absolute";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try {
      // execCommand can return false without throwing — only signal success
      // when the copy is actually confirmed.
      ok = document.execCommand("copy");
    } catch (e) {
      ok = false;
    }
    document.body.removeChild(ta);
    if (ok) done();
    else failed();
  }

  /* ---- Reading progress -------------------------------------------------- */
  var bar = document.querySelector(".progress__bar");
  if (bar) {
    var ticking = false;
    var update = function () {
      var doc = document.documentElement;
      var scrollable = doc.scrollHeight - doc.clientHeight;
      var ratio = scrollable > 0 ? doc.scrollTop / scrollable : 0;
      bar.style.transform = "scaleX(" + Math.min(1, Math.max(0, ratio)) + ")";
      ticking = false;
    };
    var onScroll = function () {
      if (!ticking) {
        window.requestAnimationFrame(update);
        ticking = true;
      }
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    update();
  }
})();
