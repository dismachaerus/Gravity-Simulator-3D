/* Controls drawer, the same on desktop and phones: hidden at first, opened by the edge tab,
   the screen edge or an edge swipe, and closed only by the tab or Escape. */
(function (root) {
  "use strict";
  var app = document.getElementById("app");
  var panel = document.getElementById("controlsPanel");
  var toggle = document.getElementById("panelToggle");
  if (!app || !panel || !toggle) return;

  var EDGE_REVEAL_WIDTH = 40;
  var SWIPE_DISTANCE = 30;
  var swipe = null;
  var upright = root.matchMedia("(orientation:portrait) and (max-width:760px)");
  /* Distance in from the edge the panel lives on: the bottom when upright, else the right. */
  function inward(event) {
    return upright.matches ? root.innerHeight - event.clientY : root.innerWidth - event.clientX;
  }
  var edgeRevealArmed = true;

  /* Draw the upright chevron as symmetric strokes, centered by its actual geometry. */
  function renderUprightArrow(visible) {

    var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "drawer-chevron");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    svg.style.position = "absolute";
    svg.style.left = "50%";
    /* The tab has a 1px top border and no bottom border: offset the padding-box anchor by -0.5px to target the outer box center. */
    svg.style.top = "calc(50% - 0.5px)";
    svg.style.width = "18px";
    svg.style.height = "18px";
    svg.style.display = "block";
    svg.style.transform = "translate(-50%, -50%)";
    svg.style.pointerEvents = "none";

    var path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", visible ? "M4 8 L12 16 L20 8" : "M4 16 L12 8 L20 16");
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", "#fff4ff");
    path.setAttribute("stroke-width", "2.5");
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");
    svg.appendChild(path);

    toggle.textContent = "";
    toggle.appendChild(svg);
  }

  function setVisible(visible) {
    app.classList.toggle("panel-collapsed", !visible);
    /* Visibility only: do not alter drawer size, position, spacing or scroll layout. */
    panel.style.setProperty("visibility", visible ? "visible" : "hidden", "important");
    panel.style.setProperty("opacity", visible ? "1" : "0", "important");
    panel.style.setProperty("pointer-events", visible ? "auto" : "none", "important");
    panel.setAttribute("aria-hidden", String(!visible));
    panel.inert = !visible;
    toggle.setAttribute("aria-expanded", String(visible));
    toggle.setAttribute("aria-label", visible ? "Hide controls panel" : "Show controls panel");
    toggle.title = visible ? "Hide controls panel" : "Show controls panel";
    if (upright.matches) {
      renderUprightArrow(visible);
    } else {
      /* Preserve the original wide-screen glyph arrows and their native text rendering. */
      toggle.textContent = visible ? "›" : "‹";
    }
  }

  /* Keep the chevron aligned with the active drawer edge after device rotation. */
  if (typeof upright.addEventListener === "function") {
    upright.addEventListener("change", function () {
      if (upright.matches) panel.scrollTop = 0;
      setVisible(!app.classList.contains("panel-collapsed"));
    });
  } else if (typeof upright.addListener === "function") {
    upright.addListener(function () {
      if (upright.matches) panel.scrollTop = 0;
      setVisible(!app.classList.contains("panel-collapsed"));
    });
  }

  function closeManually() {
    edgeRevealArmed = false;
    setVisible(false);
  }

  toggle.addEventListener("click", function () {
    if (app.classList.contains("panel-collapsed")) {
      setVisible(true);
    } else {
      closeManually();
    }
  });

  document.addEventListener("pointermove", function (event) {
    if (event.pointerType === "touch") return;

    var inRevealZone = inward(event) <= EDGE_REVEAL_WIDTH;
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
    if (event.key === "Escape" && !app.classList.contains("panel-collapsed")) {
      closeManually();
      toggle.focus();
    }
  });

  /* A swipe that starts at the active screen edge opens the panel without turning the camera. */
  document.addEventListener("pointerdown", function (event) {
    if (event.pointerType !== "touch" || !app.classList.contains("panel-collapsed")) return;
    if (event.target === toggle || inward(event) > EDGE_REVEAL_WIDTH) return;
    swipe = { id: event.pointerId, from: inward(event) };
    event.stopPropagation();
  }, true);
  document.addEventListener("pointermove", function (event) {
    if (!swipe || event.pointerId !== swipe.id) return;
    if (inward(event) - swipe.from < SWIPE_DISTANCE) return;
    swipe = null;
    setVisible(true);
  }, true);
  ["pointerup", "pointercancel"].forEach(function (type) {
    document.addEventListener(type, function () { swipe = null; }, true);
  });

  toggle.hidden = false;
  setVisible(false);
})(window);
