/*
 * Liquid ASCII — a FLIP fluid simulation rendered as ASCII glyphs.
 * Adapted for this static site from the MIT-licensed component by
 * Tirup Mehta (tirup.in/components/liquid-ascii).
 *
 * Usage: <canvas class="hero-liquid" data-liquid-ascii></canvas>
 * Ink colour follows the canvas's CSS `color`, so themes just work.
 */
(function () {
  "use strict";

  var GLYPHS =
    " .·'`^,:;Il!i><~+_-?][}{1)(|\\/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$";

  var clamp = function (v, a, b) {
    return v < a ? a : v > b ? b : v;
  };
  var fract = function (n) {
    return n - Math.floor(n);
  };
  var hash1 = function (n) {
    return fract(Math.sin(n * 12.9898) * 43758.5453);
  };
  var num = function (el, name, fallback) {
    var attr = el.getAttribute("data-" + name);
    if (attr === null || attr === "") return fallback;
    var v = parseFloat(attr);
    return isFinite(v) ? v : fallback;
  };

  function createLiquid(canvas) {
    var ctx = canvas.getContext("2d");
    if (!ctx) return;

    var cfg = {
      speed: num(canvas, "speed", 0.9),
      cellSize: num(canvas, "cell-size", 16),
      gravity: num(canvas, "gravity", -25),
      flipRatio: num(canvas, "flip-ratio", 0.3),
      pressureIters: num(canvas, "pressure-iters", 30),
      separationIters: num(canvas, "separation-iters", 3),
      overRelaxation: num(canvas, "over-relaxation", 1.5),
      fillHeight: num(canvas, "fill", 0.4),
      cursorRadius: num(canvas, "cursor-radius", 0.25),
      cursorForce: num(canvas, "cursor-force", 66),
      autoWave: canvas.getAttribute("data-auto-wave") !== "false",
      fontFamily: canvas.getAttribute("data-font") || "'JetBrains Mono', 'SF Mono', Menlo, monospace",
      characters: canvas.getAttribute("data-characters") || GLYPHS,
    };

    var dpr = function () {
      return Math.min(window.devicePixelRatio || 1, 2);
    };

    var W = 0;
    var H = 0;
    var nx = 0;
    var ny = 0;
    var h = 15;
    var U = new Float32Array(0);
    var V = new Float32Array(0);
    var U0 = new Float32Array(0);
    var V0 = new Float32Array(0);
    var WU = new Float32Array(0);
    var WV = new Float32Array(0);
    var pr = new Float32Array(0);
    var cnt = new Uint16Array(0);
    var fluid = new Uint8Array(0);
    var rspd = new Float32Array(0);
    var surfRow = new Float32Array(0);
    var dcnt = new Float32Array(0);

    var atlas = null;
    var atlasCellW = 0;
    var atlasCellH = 0;
    var atlasKey = "";
    var ink = "";

    var PMAX = 20000;
    var px = new Float32Array(PMAX);
    var py = new Float32Array(PMAX);
    var pu = new Float32Array(PMAX);
    var pv = new Float32Array(PMAX);
    var active = 0;
    var seededCount = 0;
    var lastMX = -9999;
    var lastMY = -9999;
    var lastT = 0;
    var cvx = 0;
    var cvy = 0;
    var lastInput = 0;
    var lastApply = 0;
    var prevMaxS = 999;
    var frame = 0;
    var inView = true;
    var running = false;
    var dtCur = 1 / 60;
    var lastCell = clamp(cfg.cellSize, 6, 30);
    var raf = 0;
    var last = performance.now();

    var reducedMotion =
      window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    var wallGap = function () {
      return h * 0.35;
    };
    var WALL_FRICTION = 0.985;
    var ppc = function () {
      return clamp(Math.round(cfg.separationIters) + 1, 2, 6);
    };

    var isSolid = function (i, j) {
      return i <= 0 || j <= 0 || i >= nx - 1 || j >= ny - 1;
    };
    var Ui = function (i, j) {
      return j * (nx + 1) + i;
    };
    var Vi = function (i, j) {
      return j * nx + i;
    };
    var isWallU = function (i) {
      return i <= 1 || i >= nx - 1;
    };
    var isWallV = function (j) {
      return j <= 1 || j >= ny - 1;
    };

    function zeroWallFaces() {
      for (var j = 0; j < ny; j++)
        for (var i = 0; i <= nx; i++) if (isWallU(i)) U[Ui(i, j)] = 0;
      for (var j2 = 0; j2 <= ny; j2++)
        for (var i2 = 0; i2 < nx; i2++) if (isWallV(j2)) V[Vi(i2, j2)] = 0;
    }

    function splatFaces(F, Wt, SW, SH, gx, gy, val) {
      var i0 = Math.floor(gx);
      var j0 = Math.floor(gy);
      var fx = gx - i0;
      var fy = gy - j0;
      var tap = function (i, j, w) {
        if (i < 0 || j < 0 || i >= SW || j >= SH) return;
        F[j * SW + i] += w * val;
        Wt[j * SW + i] += w;
      };
      tap(i0, j0, (1 - fx) * (1 - fy));
      tap(i0 + 1, j0, fx * (1 - fy));
      tap(i0, j0 + 1, (1 - fx) * fy);
      tap(i0 + 1, j0 + 1, fx * fy);
    }

    function sampleFaces(F, SW, SH, gx, gy) {
      var i0 = Math.floor(gx);
      var j0 = Math.floor(gy);
      var fx = gx - i0;
      var fy = gy - j0;
      var at = function (i, j) {
        return F[clamp(j, 0, SH - 1) * SW + clamp(i, 0, SW - 1)];
      };
      return (
        at(i0, j0) * (1 - fx) * (1 - fy) +
        at(i0 + 1, j0) * fx * (1 - fy) +
        at(i0, j0 + 1) * (1 - fx) * fy +
        at(i0 + 1, j0 + 1) * fx * fy
      );
    }

    function sampleU(F, x, y) {
      return sampleFaces(
        F,
        nx + 1,
        ny,
        clamp(x / h, 2, nx - 2.001),
        clamp(y / h - 0.5, 0, ny - 1.001),
      );
    }
    function sampleV(F, x, y) {
      return sampleFaces(
        F,
        nx,
        ny + 1,
        clamp(x / h - 0.5, 0, nx - 1.001),
        clamp(y / h, 2, ny - 2.001),
      );
    }

    function readInk() {
      var c = getComputedStyle(canvas).color;
      return c && c !== "rgba(0, 0, 0, 0)" ? c : "#faf9f5";
    }

    function draw() {
      ctx.setTransform(dpr(), 0, 0, dpr(), 0, 0);
      ctx.clearRect(0, 0, W, H);

      var cw = W / nx;
      var chh = H / ny;
      var depthDenom = ny * clamp(cfg.fillHeight, 0, 1) + 2;
      var ramp = cfg.characters.length > 1 ? cfg.characters : GLYPHS;
      var n = ramp.length;

      var aKey =
        cfg.fontFamily + "|" + ink + "|" + h + "|" + dpr() + "|" +
        Math.round(cw) + "|" + ramp;
      if (atlasKey !== aKey) {
        atlas = null;
        var scale = dpr();
        var sheet = document.createElement("canvas");
        sheet.width = Math.max(1, Math.ceil(cw * scale)) * n;
        sheet.height = Math.max(1, Math.ceil(chh * scale)) * 19;
        var g = sheet.getContext("2d");
        if (g) {
          var cellW = sheet.width / n;
          var cellH = sheet.height / 19;
          g.font = Math.round(h * 0.95) + "px " + cfg.fontFamily;
          g.textAlign = "center";
          g.textBaseline = "middle";
          g.fillStyle = ink;
          for (var q = 1; q <= 18; q++) {
            g.globalAlpha = q * 0.05;
            for (var gi = 1; gi < n; gi++) {
              g.fillText(ramp[gi], (gi + 0.5) * cellW, (q + 0.5) * cellH);
            }
          }
          atlas = sheet;
          atlasCellW = cellW;
          atlasCellH = cellH;
        }
        atlasKey = aKey;
      }
      if (!atlas) {
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.font = Math.round(h * 0.95) + "px " + cfg.fontFamily;
        ctx.fillStyle = ink;
      }

      if (running) {
        for (var i = 0; i < dcnt.length; i++)
          dcnt[i] += (cnt[i] - dcnt[i]) * 0.34;
      } else {
        dcnt.set(cnt);
      }

      for (var x = 0; x < nx; x++) {
        var s = ny;
        for (var y = 0; y < ny; y++) {
          var sup = dcnt[y * nx + x];
          if (x > 0) sup += dcnt[y * nx + x - 1];
          if (x < nx - 1) sup += dcnt[y * nx + x + 1];
          if (sup >= 2.4) {
            s = y;
            break;
          }
        }
        var prev = surfRow[x];
        surfRow[x] = running ? prev + (s - prev) * (s < prev ? 0.55 : 0.14) : s;
      }

      for (var yy = 0; yy < ny; yy++) {
        for (var xx = 0; xx < nx; xx++) {
          var idx0 = yy * nx + xx;
          var c = dcnt[idx0];
          var depth = yy - surfRow[xx];
          var idx;
          var alpha;
          if (depth < -0.5) {
            if (c < 1) continue;
            var asp = rspd[idx0] / c;
            if (asp < 190) continue;
            idx = Math.max(
              1,
              Math.min(
                n - 2,
                Math.floor(n * 0.55 + Math.min(1, asp / 1200) * n * 0.4),
              ),
            );
            alpha = Math.min(0.62, 0.24 + asp * 0.00042);
          } else if (depth < 0.9) {
            idx = n - 1 - Math.floor(hash1(xx + 1) * 3);
            alpha = 0.9;
          } else {
            if (c < 0.5) continue;
            var fade = Math.max(0, 1 - depth / depthDenom);
            var hh =
              Math.abs(Math.sin(xx * 12.9898 + yy * 78.233) * 43758.5453) % 1;
            var w =
              hh * fade +
              Math.min(1.2, (rspd[idx0] / Math.max(1, c)) * 0.0007 + c * 0.06);
            if (w < 0.15) continue;
            idx = Math.max(1, Math.min(n - 2, Math.floor(w * n)));
            alpha = Math.min(0.92, 0.3 + w * 0.48);
          }
          if (atlas) {
            ctx.drawImage(
              atlas,
              idx * atlasCellW,
              clamp(Math.round(alpha * 20), 1, 18) * atlasCellH,
              atlasCellW,
              atlasCellH,
              xx * cw,
              yy * chh,
              cw,
              chh,
            );
          } else {
            ctx.globalAlpha = alpha;
            ctx.fillText(ramp[idx], xx * cw + cw / 2, yy * chh + chh / 2);
            ctx.globalAlpha = 1;
          }
        }
      }
    }

    function bin() {
      cnt.fill(0);
      fluid.fill(0);
      rspd.fill(0);
      for (var p = 0; p < active; p++) {
        var i = clamp(Math.floor(px[p] / h), 0, nx - 1);
        var j = clamp(Math.floor(py[p] / h), 0, ny - 1);
        var k = j * nx + i;
        cnt[k]++;
        var ux = pu[p];
        var vy = pv[p];
        var sp = Math.sqrt(ux * ux + vy * vy);
        if (sp === sp) rspd[k] += sp;
      }
      for (var jj = 1; jj < ny - 1; jj++)
        for (var ii = 1; ii < nx - 1; ii++)
          if (cnt[jj * nx + ii] > 0) fluid[jj * nx + ii] = 1;
    }

    function step(paint) {
      frame++;
      var flip = clamp(0.4 + cfg.flipRatio, 0, 0.95);
      var g = (Math.abs(cfg.gravity) / 25) * 1500;
      for (var p0 = 0; p0 < active; p0++) pv[p0] += g * dtCur;
      U.fill(0);
      V.fill(0);
      WU.fill(0);
      WV.fill(0);
      for (var p1 = 0; p1 < active; p1++) {
        splatFaces(
          U,
          WU,
          nx + 1,
          ny,
          clamp(px[p1] / h, 0, nx - 0.001),
          clamp(py[p1] / h - 0.5, 0, ny - 1.001),
          pu[p1],
        );
        splatFaces(
          V,
          WV,
          nx,
          ny + 1,
          clamp(px[p1] / h - 0.5, 0, nx - 1.001),
          clamp(py[p1] / h, 0, ny - 0.001),
          pv[p1],
        );
      }
      for (var f1 = 0; f1 < U.length; f1++) if (WU[f1] > 1e-9) U[f1] /= WU[f1];
      for (var f2 = 0; f2 < V.length; f2++) if (WV[f2] > 1e-9) V[f2] /= WV[f2];
      zeroWallFaces();
      U0.set(U);
      V0.set(V);

      var h2dt = (h * h) / dtCur;
      var relax = clamp(cfg.overRelaxation, 1, 2);
      var iters = Math.max(1, Math.round(clamp(cfg.pressureIters, 5, 80)));
      for (var it = 0; it < iters; it++) {
        for (var j = 1; j < ny - 1; j++) {
          for (var i = 1; i < nx - 1; i++) {
            var k = j * nx + i;
            if (!fluid[k]) continue;
            var sum = 0;
            var nn = 0;
            if (!isSolid(i - 1, j)) {
              nn++;
              if (fluid[k - 1]) sum += pr[k - 1];
            }
            if (!isSolid(i + 1, j)) {
              nn++;
              if (fluid[k + 1]) sum += pr[k + 1];
            }
            if (!isSolid(i, j - 1)) {
              nn++;
              if (fluid[k - nx]) sum += pr[k - nx];
            }
            if (!isSolid(i, j + 1)) {
              nn++;
              if (fluid[k + nx]) sum += pr[k + nx];
            }
            if (nn === 0) continue;
            var div =
              (U[Ui(i + 1, j)] - U[Ui(i, j)] + V[Vi(i, j + 1)] - V[Vi(i, j)]) /
              h;
            pr[k] += relax * ((sum - div * h2dt) / nn - pr[k]);
          }
        }
      }
      for (var j2 = 1; j2 < ny - 1; j2++) {
        for (var i2 = 2; i2 < nx - 1; i2++) {
          var k2 = j2 * nx + i2;
          U[Ui(i2, j2)] -=
            dtCur *
            (((fluid[k2] ? pr[k2] : 0) - (fluid[k2 - 1] ? pr[k2 - 1] : 0)) / h);
        }
      }
      for (var j3 = 2; j3 < ny - 1; j3++) {
        for (var i3 = 1; i3 < nx - 1; i3++) {
          var k3 = j3 * nx + i3;
          V[Vi(i3, j3)] -=
            dtCur *
            (((fluid[k3] ? pr[k3] : 0) - (fluid[k3 - nx] ? pr[k3 - nx] : 0)) / h);
        }
      }
      zeroWallFaces();

      var maxS = 0;
      for (var p2 = 0; p2 < active; p2++) {
        var picU = sampleU(U, px[p2], py[p2]);
        var picV = sampleV(V, px[p2], py[p2]);
        var flipU = pu[p2] + (picU - sampleU(U0, px[p2], py[p2]));
        var flipV = pv[p2] + (picV - sampleV(V0, px[p2], py[p2]));
        var nu = (1 - flip) * picU + flip * flipU;
        var nv = (1 - flip) * picV + flip * flipV;
        var sp = Math.sqrt(nu * nu + nv * nv);
        if (sp > 1150) {
          nu *= 1150 / sp;
          nv *= 1150 / sp;
        }
        pu[p2] = nu;
        pv[p2] = nv;
        if (sp > maxS) maxS = sp;
        px[p2] += nu * dtCur;
        py[p2] += nv * dtCur;
        var wg = wallGap();
        if (px[p2] < wg) {
          px[p2] = wg;
          if (pu[p2] < 0) pu[p2] = pu[p2] < -150 ? -pu[p2] * 0.35 : 0;
          pv[p2] *= WALL_FRICTION;
        } else if (px[p2] > W - wg) {
          px[p2] = W - wg;
          if (pu[p2] > 0) pu[p2] = pu[p2] > 150 ? -pu[p2] * 0.35 : 0;
          pv[p2] *= WALL_FRICTION;
        }
        if (py[p2] < wg) {
          py[p2] = wg;
          if (pv[p2] < 0) pv[p2] = pv[p2] < -150 ? -pv[p2] * 0.22 : 0;
          pu[p2] *= WALL_FRICTION;
        } else if (py[p2] > H - wg) {
          py[p2] = H - wg;
          if (pv[p2] > 0) pv[p2] = pv[p2] > 150 ? -pv[p2] * 0.35 : 0;
          pu[p2] *= WALL_FRICTION;
        }
      }

      if (prevMaxS >= 15) {
        var kept = new Uint16Array(nx * ny);
        var wg2 = wallGap();
        var passes = clamp(Math.round(cfg.separationIters), 1, 4);
        for (var s2 = 0; s2 < passes; s2++) {
          bin();
          kept.fill(0);
          for (var p3 = 0; p3 < active; p3++) {
            var i4 = clamp(Math.floor(px[p3] / h), 1, nx - 2);
            var j4 = clamp(Math.floor(py[p3] / h), 1, ny - 2);
            var k4 = j4 * nx + i4;
            if (kept[k4] < ppc()) kept[k4]++;
            else {
              px[p3] = clamp(
                px[p3] +
                  (hash1(p3 * 3 + s2 * 131 + frame * 17) - 0.5) * h * 0.5,
                wg2,
                W - wg2,
              );
              py[p3] = clamp(
                py[p3] +
                  (hash1(p3 * 7 + s2 * 17 + frame * 41) - 0.5) * h * 0.5,
                wg2,
                H - wg2,
              );
            }
          }
        }
      }
      bin();

      if (active < seededCount * 0.8) {
        var need = Math.min(seededCount - active, 200);
        var wg3 = wallGap();
        while (need-- > 0 && active < PMAX) {
          px[active] = wg3 + Math.random() * (W - 2 * wg3);
          py[active] =
            H * (1 - cfg.fillHeight) +
            Math.random() * (H * cfg.fillHeight - wg3);
          pu[active] = 0;
          pv[active] = 0;
          active++;
        }
        bin();
      }
      if (paint) draw();
      prevMaxS = maxS;
      return maxS;
    }

    function tick(now) {
      if (!inView) {
        running = false;
        return;
      }
      var dt =
        Math.max(Math.min((now - last) / 1000, 1 / 45), 1 / 240) *
        clamp(cfg.speed, 0.1, 3);
      last = now;
      dtCur = dt / 2;
      step(false);
      var maxS = step(true);
      if (!isFinite(maxS)) {
        seed();
        draw();
      }
      // Idle swell: travelling waves along the surface keep the tank
      // breathing when the cursor is away.
      if (cfg.autoWave && now - lastInput > 1200) {
        var t = now * 0.0014;
        var span = Math.max(1, W);
        for (var p = 0; p < active; p++) {
          var i = Math.floor(px[p] / h);
          if (i < 1 || i >= nx - 1) continue;
          var j = Math.floor(py[p] / h);
          if (j <= 0 || j >= ny) continue;
          var k = j * nx + i;
          if (!fluid[k] || fluid[k - nx]) continue;
          var phase = (px[p] / span) * Math.PI * 3 - t;
          pv[p] += Math.sin(phase) * 12;
          pu[p] += Math.cos(phase) * 4.5;
        }
      }
      if (!cfg.autoWave && maxS < 4 && now - lastInput > 900) {
        running = false;
        return;
      }
      raf = requestAnimationFrame(tick);
    }

    function wake() {
      if (reducedMotion || running) return;
      if (!inView) return;
      running = true;
      prevMaxS = 999;
      last = performance.now();
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(tick);
    }

    function seed() {
      active = 0;
      var y0 = H * (1 - clamp(cfg.fillHeight, 0, 1));
      for (var j = 1; j < ny - 1 && active < PMAX; j++) {
        for (var i = 1; i < nx - 1 && active < PMAX; i++) {
          if ((j + 0.5) * h < y0) continue;
          for (var n = 0; n < ppc() && active < PMAX; n++) {
            px[active] = (i + Math.random()) * h;
            py[active] = (j + Math.random()) * h;
            pu[active] = 0;
            pv[active] = 0;
            active++;
          }
        }
      }
      seededCount = active;
      pr.fill(0);
      bin();
    }

    function targetCount() {
      var y0 = H * (1 - clamp(cfg.fillHeight, 0, 1));
      var cells = 0;
      for (var j = 1; j < ny - 1; j++) {
        if ((j + 0.5) * h < y0) continue;
        cells += nx - 2;
      }
      return Math.min(PMAX, cells * ppc());
    }

    function matchDensity() {
      var wg = wallGap();
      var y0 = H * (1 - clamp(cfg.fillHeight, 0, 1));
      var span = Math.max(1, H - wg - y0);
      var need = targetCount() - active;
      while (need-- > 0 && active < PMAX) {
        px[active] = wg + Math.random() * Math.max(1, W - 2 * wg);
        py[active] = Math.min(H - wg, y0 + Math.random() * span);
        pu[active] = 0;
        pv[active] = 0;
        active++;
      }
      var target = targetCount();
      while (active > target) {
        var victim = (Math.random() * active) | 0;
        active--;
        px[victim] = px[active];
        py[victim] = py[active];
        pu[victim] = pu[active];
        pv[victim] = pv[active];
      }
      seededCount = active;
      bin();
    }

    function rebuild() {
      var r = canvas.getBoundingClientRect();
      W = Math.max(200, Math.floor(r.width));
      H = Math.max(200, Math.floor(r.height || 320));
      var budget = 6000;
      h = Math.max(lastCell, Math.sqrt((W * H) / budget));
      var scale = dpr();
      canvas.width = Math.floor(W * scale);
      canvas.height = Math.floor(H * scale);
      nx = Math.max(8, Math.floor(W / h));
      ny = Math.max(8, Math.floor(H / h));
      var n = nx * ny;
      U = new Float32Array(ny * (nx + 1));
      V = new Float32Array((ny + 1) * nx);
      U0 = new Float32Array(ny * (nx + 1));
      V0 = new Float32Array((ny + 1) * nx);
      WU = new Float32Array(ny * (nx + 1));
      WV = new Float32Array((ny + 1) * nx);
      pr = new Float32Array(n);
      cnt = new Uint16Array(n);
      fluid = new Uint8Array(n);
      rspd = new Float32Array(n);
      dcnt = new Float32Array(n);
      surfRow = new Float32Array(nx);
      surfRow.fill(ny);
    }

    function resize() {
      fitToTarget()
      var oldW = W;
      var oldH = H;
      rebuild();
      if (oldW > 0 && oldH > 0 && active > 0) {
        var sx = W / oldW;
        var sy = H / oldH;
        var wg = wallGap();
        var keep = Math.min(active, PMAX);
        for (var p = 0; p < keep; p++) {
          px[p] = clamp(px[p] * sx, wg, W - wg);
          py[p] = clamp(py[p] * sy, wg, H - wg);
        }
        active = keep;
        pr.fill(0);
        matchDensity();
      } else {
        seed();
      }
      draw();
      wake();
    }

    var resizeTimerId = 0;
    function queueResize() {
      clearTimeout(resizeTimerId);
      resizeTimerId = setTimeout(resize, 150);
    }

    // Stretch the canvas down to the divider above the roles list so the
    // fluid ends on the same line the section does.
    function fitToTarget() {
      var sel = canvas.getAttribute("data-fill-to");
      if (!sel) return;
      var target = document.querySelector(sel);
      if (!target) return;
      var cTop = canvas.getBoundingClientRect().top + window.scrollY;
      var tTop = target.getBoundingClientRect().top + window.scrollY;
      var height = Math.max(320, Math.round(tTop - cTop));
      var current = canvas.getBoundingClientRect().height;
      if (Math.abs(current - height) > 1) {
        canvas.style.height = height + "px";
      }
    }

    function touching(cx, cy) {
      var i = Math.floor(cx / h);
      var j = Math.floor(cy / h);
      for (var jj = j - 1; jj <= j + 1; jj++)
        for (var ii = i - 1; ii <= i + 1; ii++) {
          if (ii < 1 || jj < 1 || ii >= nx - 1 || jj >= ny - 1) continue;
          if (cnt[jj * nx + ii] > 0) return true;
        }
      return false;
    }

    function onPoint(clientX, clientY) {
      var r = canvas.getBoundingClientRect();
      var x = clientX - r.left;
      var y = clientY - r.top;
      var now = performance.now();
      var dte = Math.max((now - lastT) / 1000, 1 / 240);
      if (x < 0 || y < 0 || x > r.width || y > r.height) {
        lastMX = x;
        lastMY = y;
        lastT = now;
        return;
      }
      if (lastMX > -9000) {
        cvx += (clamp((x - lastMX) / dte, -4000, 4000) - cvx) * 0.45;
        cvy += (clamp((y - lastMY) / dte, -4000, 4000) - cvy) * 0.45;
      }
      lastT = now;
      lastMX = x;
      lastMY = y;
      if (!touching(x, y)) return;
      lastInput = now;
      if (now - lastApply < 16) return;
      lastApply = now;
      var R = cfg.cursorRadius * Math.min(W, H);
      var fscale = cfg.cursorForce / 66;
      var spd = Math.sqrt(cvx * cvx + cvy * cvy);
      for (var p = 0; p < active; p++) {
        var dx = px[p] - x;
        var dy = py[p] - y;
        var d2 = dx * dx + dy * dy;
        if (d2 > R * R) continue;
        var d = Math.sqrt(d2);
        var f = 1 - d / R;
        f *= f;
        pu[p] += (cvx * 0.3 + (dx / (d + 1)) * spd * 0.22) * f * fscale;
        pv[p] += (cvy * 0.42 + (dy / (d + 1)) * spd * 0.22) * f * fscale;
      }
      wake();
    }

    function onPointerEnd() {
      lastMX = -9999;
      lastMY = -9999;
      cvx = 0;
      cvy = 0;
    }

    window.addEventListener(
      "pointermove",
      function (e) {
        onPoint(e.clientX, e.clientY);
      },
      { passive: true },
    );
    window.addEventListener(
      "pointerdown",
      function (e) {
        onPoint(e.clientX, e.clientY);
      },
      { passive: true },
    );
    window.addEventListener("blur", onPointerEnd);

    var ro = new ResizeObserver(queueResize);
    ro.observe(canvas);

    window.addEventListener("resize", fitToTarget);

    // The site's language toggle re-flows the hero copy, so the divider
    // moves; refit and rebuild the grid at the new size.
    document.addEventListener("xyc:lang", function () {
      fitToTarget();
      queueResize();
    });

    if ("IntersectionObserver" in window) {
      var io = new IntersectionObserver(function (entries) {
        var was = inView;
        inView = entries[0].isIntersecting;
        if (inView && !was) wake();
      });
      io.observe(canvas);
    }

    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) {
        last = performance.now();
        wake();
      }
    });

    // Follow theme changes: rebuild the glyph atlas in the new ink colour.
    if (window.MutationObserver) {
      var mo = new MutationObserver(function () {
        var next = readInk();
        if (next !== ink) {
          ink = next;
          atlasKey = "";
          draw();
        }
      });
      mo.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["data-theme", "class"],
      });
    }

    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(function () {
        fitToTarget();
        queueResize();
        atlasKey = "";
        draw();
      });
    }

    ink = readInk();
    resize();
    if (!reducedMotion) wake();
  }

  function boot() {
    var nodes = document.querySelectorAll("canvas[data-liquid-ascii]");
    for (var i = 0; i < nodes.length; i++) {
      try {
        createLiquid(nodes[i]);
      } catch (err) {
        if (window.console && console.warn) console.warn("liquid-ascii:", err);
      }
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
