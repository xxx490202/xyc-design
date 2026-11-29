/*
 * Blinking Squares — a twinkling grid of squares.
 * Pure Canvas 2D (no WebGL) so it animates in every browser; the grid,
 * density ramp and per-cell twinkle follow the React Bits component's math.
 *
 * Usage: <canvas class="blink-squares" data-blinking-squares></canvas>
 * Square colour follows the canvas's CSS `color` (so it tracks the theme).
 */
(function () {
  "use strict";

  var clamp = function (v, a, b) {
    return v < a ? a : v > b ? b : v;
  };
  var fract = function (n) {
    return n - Math.floor(n);
  };
  var hash = function (x, y) {
    return fract(Math.sin(x * 127.1 + y * 311.7) * 43758.5453);
  };
  var num = function (el, name, fallback) {
    var attr = el.getAttribute("data-" + name);
    if (attr === null || attr === "") return fallback;
    var v = parseFloat(attr);
    return isFinite(v) ? v : fallback;
  };
  var parseColor = function (str) {
    var m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(str || "");
    if (m) return "rgba(" + m[1] + "," + m[2] + "," + m[3] + ",";
    var h = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec((str || "").trim());
    if (h) {
      return (
        "rgba(" +
        parseInt(h[1], 16) +
        "," +
        parseInt(h[2], 16) +
        "," +
        parseInt(h[3], 16) +
        ","
      );
    }
    return "rgba(255,255,255,";
  };

  function createField(canvas) {
    var ctx = canvas.getContext("2d");
    if (!ctx) return;

    var cfg = {
      direction: canvas.getAttribute("data-direction") || "right",
      gridSize: num(canvas, "grid-size", 52),
      squareSize: num(canvas, "square-size", 0.57),
      fadeStart: num(canvas, "fade-start", 0.65),
      fadeEnd: num(canvas, "fade-end", 1),
      falloff: num(canvas, "falloff", 1.25),
      minBrightness: num(canvas, "min-brightness", 0.55),
      twinkleSpeed: num(canvas, "twinkle-speed", 1.4),
      twinkleStrength: num(canvas, "twinkle-strength", 0.94),
      intensity: num(canvas, "intensity", 1),
      opacity: num(canvas, "opacity", 1),
      dpr: num(canvas, "dpr", 1.5),
    };

    var ink = "rgba(255,255,255,";
    var fillCache = {};
    var readColor = function () {
      ink = parseColor(getComputedStyle(canvas).color);
      fillCache = {};
    };
    readColor();
    var fillFor = function (alpha) {
      var q = Math.round(clamp(alpha, 0, 1) * 60);
      var v = fillCache[q];
      if (!v) {
        v = ink + (q / 60).toFixed(3) + ")";
        fillCache[q] = v;
      }
      return v;
    };

    var W = 1;
    var H = 1;
    var cols = 1;
    var rows = 1;
    var cellW = 8;
    var cellH = 8;
    var scale = 1;
    var last = 0;
    var time = 0;
    var raf = 0;
    var running = false;
    var inView = true;

    function resize() {
      var r = canvas.getBoundingClientRect();
      W = Math.max(1, r.width);
      H = Math.max(1, r.height);
      scale = Math.min(window.devicePixelRatio || 1, clamp(cfg.dpr, 1, 3));
      var w = Math.max(1, Math.floor(W * scale));
      var h = Math.max(1, Math.floor(H * scale));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      var grid = Math.max(4, Math.min(400, cfg.gridSize));
      var cell = Math.max(W, H) / grid;
      cols = Math.max(1, Math.round(W / cell));
      rows = Math.max(1, Math.round(H / cell));
      cellW = W / cols;
      cellH = H / rows;
    }

    function draw() {
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.clearRect(0, 0, W, H);

      var size = Math.min(cellW, cellH);
      var side = Math.max(1, size * clamp(cfg.squareSize, 0.05, 0.98));
      var start = clamp(cfg.fadeStart, 0, 0.999);
      var end = Math.max(start + 0.001, clamp(cfg.fadeEnd, 0, 1));
      var curve = clamp(cfg.falloff, 0.3, 6);
      var minB = clamp(cfg.minBrightness, 0, 1);
      var speed = clamp(cfg.twinkleSpeed, 0, 4);
      var strength = clamp(cfg.twinkleStrength, 0, 1);
      var master = clamp(cfg.intensity, 0, 2);
      var alphaMaster = clamp(cfg.opacity, 0, 1);
      var span = 1 / (end - start);

      for (var j = 0; j < rows; j++) {
        for (var i = 0; i < cols; i++) {
          var u;
          if (cfg.direction === "right") u = (i + 0.5) / cols;
          else if (cfg.direction === "left") u = 1 - (i + 0.5) / cols;
          else if (cfg.direction === "top") u = 1 - (j + 0.5) / rows;
          else u = (j + 0.5) / rows;
          if (u <= start) continue;
          var density = Math.pow(clamp((u - start) * span, 0, 1), curve);
          if (hash(i, j) >= density) continue;

          var brightness = minB + (1 - minB) * hash(i + 40.1, j + 17.7);
          if (strength > 0 && speed > 0) {
            var phase = hash(i + 91.1, j + 63.3) * Math.PI * 2;
            var cellSpeed = speed * (0.6 + 0.8 * hash(i + 47.3, j + 22.9));
            var pulse = 0.5 + 0.5 * Math.sin(time * cellSpeed + phase);
            brightness *= 1 - strength + strength * pulse;
          }
          var alpha = clamp(brightness * master * alphaMaster, 0, 1);
          if (alpha < 0.004) continue;

          ctx.fillStyle = fillFor(alpha);
          ctx.fillRect(
            i * cellW + (cellW - side) / 2,
            j * cellH + (cellH - side) / 2,
            side,
            side
          );
        }
      }
    }

    function tick(now) {
      if (!inView || document.hidden) {
        running = false;
        return;
      }
      if (!last) last = now;
      var delta = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      time += delta;
      draw();
      raf = requestAnimationFrame(tick);
    }

    function start() {
      if (running || !inView) return;
      running = true;
      last = 0;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(tick);
    }

    var ro = new ResizeObserver(function () {
      resize();
      draw();
    });
    ro.observe(canvas);

    if ("IntersectionObserver" in window) {
      var io = new IntersectionObserver(
        function (entries) {
          var was = inView;
          inView = entries[0].isIntersecting;
          if (inView && !was) start();
          else if (!inView) {
            running = false;
            cancelAnimationFrame(raf);
          }
        },
        { rootMargin: "120px" }
      );
      io.observe(canvas);
    }

    if (window.MutationObserver) {
      var mo = new MutationObserver(function () {
        readColor();
        draw();
      });
      mo.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["data-theme", "class"],
      });
    }

    window.addEventListener("resize", function () {
      resize();
      draw();
    });

    resize();
    draw();
    start();
  }

  function boot() {
    var nodes = document.querySelectorAll("canvas[data-blinking-squares]");
    for (var i = 0; i < nodes.length; i++) {
      try {
        createField(nodes[i]);
      } catch (err) {
        if (window.console && console.warn) console.warn("blinking-squares:", err);
      }
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
