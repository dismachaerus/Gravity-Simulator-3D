/* Desktop edge-reveal controls drawer. Mobile layout and controls stay untouched. */
(function (root) {
  "use strict";
  var app = document.getElementById("app");
  var panel = document.getElementById("controlsPanel");
  var toggle = document.getElementById("panelToggle");
  if (!app || !panel || !toggle) return;

  var EDGE_REVEAL_WIDTH = 40;
  var isDesktop = root.innerWidth > 760;
  var edgeRevealArmed = true;

  function setVisible(visible) {
    app.classList.toggle("panel-collapsed", !visible);
    panel.setAttribute("aria-hidden", String(!visible));
    panel.inert = !visible;
    toggle.setAttribute("aria-expanded", String(visible));
    toggle.setAttribute("aria-label", visible ? "Hide controls panel" : "Show controls panel");
    toggle.title = visible ? "Hide controls panel" : "Show controls panel";
    toggle.textContent = visible ? "›" : "‹";
  }

  function closeManually() {
    edgeRevealArmed = false;
    setVisible(false);
  }

  toggle.addEventListener("click", function () {
    if (!isDesktop) return;
    if (app.classList.contains("panel-collapsed")) {
      setVisible(true);
    } else {
      closeManually();
    }
  });

  document.addEventListener("pointermove", function (event) {
    if (!isDesktop || event.pointerType === "touch") return;

    var inRevealZone = event.clientX >= root.innerWidth - EDGE_REVEAL_WIDTH;
    if (!inRevealZone) {
      edgeRevealArmed = true;
      return;
    }

    if (app.classList.contains("panel-collapsed") && edgeRevealArmed) {
      edgeRevealArmed = false;
      setVisible(true);
    }
  }, { passive: true });

  document.addEventListener("keydown", function (event) {
    if (isDesktop && event.key === "Escape" && !app.classList.contains("panel-collapsed")) {
      closeManually();
      toggle.focus();
    }
  });

  function syncViewportMode() {
    var nextIsDesktop = root.innerWidth > 760;
    if (nextIsDesktop === isDesktop) return;
    isDesktop = nextIsDesktop;

    if (isDesktop) {
      toggle.hidden = false;
      edgeRevealArmed = true;
      setVisible(false);
    } else {
      app.classList.remove("panel-collapsed");
      panel.removeAttribute("aria-hidden");
      panel.inert = false;
      toggle.hidden = true;
    }
  }

  root.addEventListener("resize", syncViewportMode);

  if (isDesktop) {
    toggle.hidden = false;
    setVisible(false);
  } else {
    app.classList.remove("panel-collapsed");
    panel.removeAttribute("aria-hidden");
    panel.inert = false;
    toggle.hidden = true;
  }
})(window);
