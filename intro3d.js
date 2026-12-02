// Intro: a catalog envelope floating in the middle of a sheet of gridded paper,
// slowly turning, drawn in fine black ink dots like a stippled specimen plate.
// Its back has a cord-and-button closure and a 3D red wax seal over the
// flap's edge; the cord's loose end hangs and swings with the float.
//
// The scene is rendered once to a buffer holding, per pixel, how lit the
// surface is and a random number fixed to the surface itself; a second pass
// turns that into ink dots on the paper. Because the random numbers ride on
// the surfaces, the dots stay put as it turns: no crawling, no flicker.
//
// Hands on: drag to spin it (it keeps the spin, then settles back to its slow
// turn), two fingers (or a right-drag) to move it, and grab the cord's end to
// pull it: pulled taut, it slips round the buttons and comes undone. Once it is
// undone the envelope turns to face you, the flap lifts, a card slides out (the
// home page, blurred), the envelope drops away, and the card grows to fill the
// screen as the intro fades into the page. A tap does all of it for you.
//
// main.js calls window.__envelope.open(onEnter) on the tap; without WebGL, or
// with reduced motion, the flat seal stays and the tap enters straight away.

import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

const intro = document.getElementById("intro");
const button = intro?.querySelector(".intro__seal");
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

// The envelope in its own units: 0.7 wide, 1 tall, its back facing +z.
const EW = 0.7, EH = 1;
const HINGE = EH / 2, DF = 0.3, EDGE_Y = HINGE - DF;
const LIFT = 0.0016;                       // the closed flap, off the back
const BACK_TOP = HINGE - 0.026;            // the back panel stops short of the fold: the mouth
const N = 30;                              // flap particles, fold to edge
const RB = 0.036;                          // button radius
const DISC_Z = 0.0115;                     // the disc, raised on its stem
const YT = EDGE_Y + 0.072, YB = EDGE_Y - 0.084;
const RR = 0.0026;                         // cord radius: a thin cotton cord
const M = 300;                             // cord particles
const SEAL = 0.19, SX = 0.205, SY = EDGE_Y - 0.004, SEAL_H = 0.014;
const CW = EW - 0.05, CH = 0.9, CY = -EH / 2 + 0.025 + CH / 2;   // the card inside
const SPIN = 12;                           // seconds a turn
const G_LOCAL = 30;                        // gravity, in envelope heights a second²

const clamp01 = (x) => Math.min(Math.max(x, 0), 1);
const sstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const ease = (x) => 0.5 - 0.5 * Math.cos(Math.PI * clamp01(x));
const easeOut = (x) => 1 - Math.pow(1 - clamp01(x), 3);

if (intro && button && !reduce) {
  init().catch((error) => {
    console.warn("Envelope unavailable, keeping the flat seal:", error);
    intro.classList.remove("is-3d", "is-live");
  });
}

async function init() {
  const canvas = document.createElement("canvas");
  canvas.className = "intro__envelope";
  canvas.setAttribute("aria-hidden", "true");
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: "high-performance" });
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const [gltf, cardTex, sharpTex] = await Promise.all([
    new GLTFLoader().loadAsync("assets/3d/wax-seal.glb"),
    new THREE.TextureLoader().loadAsync("assets/img/home-blur.jpg"),
    new THREE.TextureLoader().loadAsync("assets/img/hero-boys.jpg"),   // the home page's own photo, cached
  ]);
  for (const t of [cardTex, sharpTex]) { t.minFilter = THREE.LinearFilter; t.generateMipmaps = false; }
  const IA = cardTex.image.width / cardTex.image.height;

  const scene = new THREE.Scene();
  const D = 0.5 / Math.tan(THREE.MathUtils.degToRad(14));
  // near and far hug the envelope, so the depth buffer has the precision to
  // keep paper, card and cord apart (phones clipped them through each other)
  const camera = new THREE.PerspectiveCamera(28, 1, D - 1.2, D + 2.5);
  const EL = 0.12;                                           // seen a little from above
  camera.position.set(0, D * Math.sin(EL), D * Math.cos(EL));
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();

  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8a8a, 0.7));
  // the key: a lamp up and to the left, near enough that its light falls off
  // across the paper
  const sun = new THREE.SpotLight(0xffffff, 9, 0, 0.75, 1, 2);
  const SUN = new THREE.Vector3(-0.9, 1.2, 1.5).normalize();
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { near: 0.4, far: 4 });
  sun.shadow.bias = -0.0003;
  sun.shadow.normalBias = 0.0012;
  scene.add(sun, sun.target);

  // every surface's dot size, kept at about 1.3 device pixels
  const cells = [];
  const ink = (mat, k = 1) => { const u = { value: 0.002 }; cells.push([u, k]); return inkify(mat, u); };

  const E = envelope({ gltf, ink, renderer });
  scene.add(E.env, E.ropeMesh);

  // the card: the home page, blurred, written to the buffer as its own uv
  const cardMat = new THREE.ShaderMaterial({
    uniforms: { uCrop: { value: new THREE.Vector4(0, 0, 1, 1) } },
    vertexShader: "uniform vec4 uCrop; varying vec2 vUv; void main() { vUv = uCrop.xy + uv * uCrop.zw; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: "varying vec2 vUv; void main() { gl_FragColor = vec4(vUv, 1.0, 1.0); }",
    side: THREE.DoubleSide,
  });
  const card = new THREE.Mesh(E.cardGeo, cardMat);
  card.castShadow = true;
  card.frustumCulled = false;
  E.env.add(card);
  E.cardMesh = card;
  function crop(sx = 1, sy = 1) {
    const ar = (CW * sx) / (CH * sy);
    const zw = ar < IA ? ar / IA : 1, zh = ar < IA ? 1 : IA / ar;
    cardMat.uniforms.uCrop.value.set((1 - zw) / 2, (1 - zh) / 2, zw, zh);
  }
  crop();

  // the buffer the scene is drawn to, and the pass that draws it in ink
  const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  target.depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);   // 24-bit depth everywhere
  const post = new THREE.ShaderMaterial({
    uniforms: { tG: { value: target.texture }, tCard: { value: cardTex }, tSharp: { value: sharpTex }, uBloom: { value: 0 }, uSharp: { value: 0 }, uRes: { value: new THREE.Vector2(1, 1) }, uDpr: { value: 1 }, uExp: { value: 0.95 } },
    vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
    fragmentShader: POST,
    depthTest: false, depthWrite: false,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), post);
  quad.frustumCulled = false;
  const postScene = new THREE.Scene();
  postScene.add(quad);
  const postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const CLEAR = new THREE.Color(1, 0, 0);

  // ---- everything that depends on the screen's shape -------------------
  let A = 1, vw = 1, vh = 1, scale = 0.4;
  function build() {
    const ir = intro.getBoundingClientRect();
    vw = Math.max(ir.width, 1); vh = Math.max(ir.height, 1); A = vw / vh;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(dpr);
    renderer.setSize(vw, vh, false);
    const W = Math.round(vw * dpr), H = Math.round(vh * dpr);
    target.setSize(W, H);
    post.uniforms.uRes.value.set(W, H);
    post.uniforms.uDpr.value = dpr;
    camera.aspect = A;
    camera.updateProjectionMatrix();
    scale = Math.min(0.46, 0.86 * A);                         // its height, as a share of the screen's
    E.setScale(scale);
    const cellWorld = 1.3 / H;                                // the screen is 1 world unit high at the envelope
    for (const [u, k] of cells) u.value = cellWorld / (k === "world" ? 1 : scale * k);
    // the tap area, for the keyboard: the envelope
    const w = EW * scale * vh * 1.08, h = EH * scale * vh * 1.06;
    Object.assign(button.style, { left: `${vw / 2}px`, top: `${vh / 2}px`, width: `${w}px`, height: `${h}px` });
  }

  // ---- how it's held: the float, the user's spin and pan -----------------
  const OMEGA = (2 * Math.PI) / SPIN;
  const ctl = { yaw: 0, yawV: OMEGA, pitch: 0, pitchV: 0, px: 0, py: 0, pvx: 0, pvy: 0, tx: 0, ty: 0, spin: false, pan: false };
  const face = { on: false, t0: 0, y0: 0, v0: 0, delta: 0, dur: 1 };   // turning to face you
  const fall = { on: false, x: 0, y: 0, z: 0, vy: 0, rx: 0, vrx: 0, rz: 0, vrz: 0 };
  let tau = 0, fA = 1;                                          // time; how much it floats

  function startFacing() {
    if (face.on) return;
    const two = Math.PI * 2, v0 = Math.max(-4, Math.min(4, ctl.yawV));
    const r = ((ctl.yaw % two) + two) % two;
    let delta = v0 >= 0 ? two - r : -r;                         // on round the way it is turning
    if (Math.abs(delta) > 1.3 * Math.PI) delta -= Math.sign(delta) * two;
    Object.assign(face, { on: true, t0: tau, y0: ctl.yaw, v0, delta, dur: 0.9 + 0.35 * Math.abs(delta) / Math.PI });
    ctl.spin = ctl.pan = false;
  }

  function hold(h) {
    if (face.on) {
      const s = clamp01((tau - face.t0) / face.dur);
      // a cubic that leaves at the turning speed and arrives at rest
      const h10 = s * s * s - 2 * s * s + s, h01 = -2 * s * s * s + 3 * s * s;
      ctl.yaw = face.y0 + h10 * face.v0 * face.dur + h01 * face.delta;
      ctl.yawV = 0;
      fA = 1 - ease(s);
    } else if (ctl.spin) {
      ctl.yawV *= Math.exp(-h / 0.12);                          // held still, it stops
    } else {
      ctl.yawV += (OMEGA - ctl.yawV) * (1 - Math.exp(-h / 1.6));   // let go, it eases back to its slow turn
      ctl.yaw += ctl.yawV * h;
    }
    if (!ctl.spin) { ctl.pitchV += (-25 * ctl.pitch - 10 * ctl.pitchV) * h; ctl.pitch += ctl.pitchV * h; }
    if (!ctl.pan && seq.on) {
      // opening: it comes back to the middle of the screen
      ctl.pvx += (-16 * ctl.px - 8 * ctl.pvx) * h; ctl.px += ctl.pvx * h;
      ctl.pvy += (-16 * ctl.py - 8 * ctl.pvy) * h; ctl.py += ctl.pvy * h;
    } else if (!ctl.pan) {
      // let go, it glides to a stop where you left it, kept on the screen
      const fr = Math.exp(-h / 0.35), bx = Math.max(A / 2 - 0.15 * scale, 0), by = Math.max(0.5 - 0.2 * scale, 0);
      const ox = Math.abs(ctl.px) - bx, oy = Math.abs(ctl.py) - by;
      ctl.pvx = ctl.pvx * fr - (ox > 0 ? Math.sign(ctl.px) * ox * 60 * h : 0);
      ctl.pvy = ctl.pvy * fr - (oy > 0 ? Math.sign(ctl.py) * oy * 60 * h : 0);
      ctl.px += ctl.pvx * h; ctl.py += ctl.pvy * h;
    }
    if (ctl.pan) { const d = Math.exp(-h / 0.08); ctl.pvx *= d; ctl.pvy *= d; }   // held still, no fling
    // carried, it swings a little against the way it moves
    const k = 1 - Math.exp(-h / 0.14);
    ctl.tx += (Math.max(-0.35, Math.min(0.35, -ctl.pvx * 0.55)) - ctl.tx) * k;
    ctl.ty += (Math.max(-0.3, Math.min(0.3, -ctl.pvy * 0.4)) - ctl.ty) * k;
    if (fall.on) {
      const g = G_LOCAL * scale;                                // paper: it falls, but the air holds it back
      fall.vy += (-g + 1.4 * fall.vy * fall.vy) * h; fall.y += fall.vy * h;
      const clear = sstep(0.12, 0.3, -fall.y / scale);          // it tips only once it is off the card
      fall.vrx += 1.8 * clear * h; fall.rx += fall.vrx * h;
      fall.vrz -= 0.7 * clear * h; fall.rz += fall.vrz * h;
      fall.x += 0.04 * h;
      fall.z -= 0.55 * scale * h;                               // back, away from the card: under its shadow
    }
  }

  function pose() {
    const { env } = E, t = tau;
    const bob = 0.014 * Math.sin(0.8 * t) + 0.006 * Math.sin(1.9 * t + 1.3);
    // as the card is drawn out the envelope goes down, so the card stays in the middle
    env.position.set(ctl.px + 0.006 * Math.sin(0.37 * t) * fA + fall.x, ctl.py + bob * fA + fall.y - E.cardSlide * scale, fall.z);
    env.rotation.set(
      ctl.pitch + ctl.ty + (0.07 * Math.sin(0.55 * t + 0.5) + 0.03 * Math.sin(1.3 * t)) * fA + fall.rx,
      ctl.yaw,
      (0.05 * Math.sin(0.43 * t + 2) + 0.02 * Math.sin(1.1 * t + 0.3)) * fA + fall.rz + ctl.tx,
      "YXZ",
    );
    env.updateMatrixWorld(true);
  }

  // ---- the opening --------------------------------------------------------
  const seq = { on: false, auto: null, U: -1, lift: 0, held: 0, slide: 0, fall: 0, fill: 0, fillEnd: 0, endAt: 0 };
  let onEnter = null, entered = false;
  const fillFrom = { p: new THREE.Vector3(), q: new THREE.Quaternion(), s: new THREE.Vector3() };
  const V = new THREE.Vector3();

  // the tap: a hand takes the cord's end and draws it off, down and towards you
  function startTap() {
    if (seq.on) return;
    seq.on = true;
    startFacing();
    if (seq.U < 0) seq.auto = { t0: tau + Math.min(face.dur * 0.45, 0.5), from: null };
    dropDrag();
  }

  function undone() {
    seq.U = tau; seq.on = true;
    startFacing();
    seq.lift = Math.max(tau + 0.35, face.t0 + face.dur - 0.15);
    seq.held = seq.lift + 0.95;
    seq.slide = seq.lift + 0.55;
    seq.fall = seq.slide + 1.0;
    seq.fill = seq.fall + 0.45;
    seq.fillEnd = seq.fill + 0.95;
  }

  function opening(h) {
    const R = E.rope, S = E.sim;
    // the hand: it takes the cord's end and carries it round and round the
    // top button, the way that unwinds it, until it comes free. It works in
    // the envelope's own space, so it turns with the envelope.
    const a = seq.auto;
    if (a && seq.U < 0 && tau >= a.t0) {
      if (!a.from) { const e = R.end(); a.from = E.env.worldToLocal(V.set(e[0], e[1], e[2])).clone(); E.grab(M - 1, e); }
      const t = tau - a.t0, rh = RB * 2.2, zh = E.topZ + 0.025, T0 = 0.45, TURN = 0.45, T1 = T0 + 3 * TURN;
      if (t < T0) {
        const u = ease(t / T0);
        V.set(a.from.x + (rh * Math.cos(-0.3) - a.from.x) * u, a.from.y + (YT + rh * Math.sin(-0.3) - a.from.y) * u, a.from.z + (zh - a.from.z) * u);
      } else if (t < T1) {
        const ph = -0.3 + (t - T0) * 2 * Math.PI / TURN;         // round the way that unwinds it
        R.auto = true; R.release = clamp01((t - T0) / (2.2 * TURN));
        V.set(rh * Math.cos(ph), YT + rh * Math.sin(ph), zh + 0.008 * Math.sin(ph));
      } else {
        const u = easeOut((t - T1) / 0.6), ph = -0.3;               // and away, down and towards you
        V.set(rh * Math.cos(ph) + 0.05 * u, YT + rh * Math.sin(ph) - 0.25 * u, zh + 0.12 * u);
        R.release = 1;
      }
      E.env.localToWorld(V);
      E.pull([V.x, V.y, V.z]);
    }
    if (seq.U < 0 && R.off) undone();                         // nothing left round the top button
    if (seq.U < 0) return;
    // free, the hand lets the end drop: the cord hangs from the lower button
    if (a && R.g >= 0 && tau > seq.U + 0.15) E.letGo();
    // the wax over the flap's edge cracks as the flap is tugged
    if (tau >= seq.lift + 0.08) E.crack();
    // the flap, lifted by its edge and laid back over the top
    R.closed = tau < seq.lift;
    if (tau >= seq.lift && tau < seq.fall) {
      const x = clamp01((tau - seq.lift) / (seq.held - seq.lift));
      const peel = x < 0.18 ? 0.1 * easeOut(x / 0.18) : 0.1 + 3.45 * ease((x - 0.18) / 0.82);
      const r = S.LF * (1 - 0.08 * Math.sin(Math.PI * clamp01(x * 1.1)));
      S.pin = { u: -r * Math.cos(peel), z: r * Math.sin(peel), w: 0.5 };
      S.open = true;
    } else S.pin = null;
    S.lag = tau > seq.lift && tau < seq.fall ? 0.5 * Math.sin(Math.PI * clamp01((tau - seq.lift) / (seq.held - seq.lift + 0.25))) : 0;
    // the card, drawn up out of the mouth
    if (!E.cardFree) E.cardSlide = 0.82 * ease((tau - seq.slide) / 1.1);
    // its colour comes through the ink as it leaves, and it sharpens as it fills the screen
    post.uniforms.uBloom.value = ease((tau - seq.fall + 0.15) / (seq.fillEnd - seq.fall - 0.05));
    post.uniforms.uSharp.value = ease((tau - seq.fill - 0.3) / (seq.fillEnd - seq.fill - 0.25));
    // the envelope drops away from it
    if (tau >= seq.fall && !fall.on) {
      fall.on = true;
      E.letGo(); dropDrag();
      E.cardFree = true;
      scene.attach(card);
    }
    if (E.cardFree) {
      if (tau < seq.fill) {
        card.position.y += 0.02 * scale * (1 / 240);            // left in the air, it hangs a moment
        card.position.z += 0.3 * scale * (1 / 240);             // drifting towards you, its shadow on the paper
        card.getWorldPosition(fillFrom.p); card.getWorldQuaternion(fillFrom.q); fillFrom.s.copy(card.scale);
      } else {
        const x = ease((tau - seq.fill) / (seq.fillEnd - seq.fill));
        card.position.lerpVectors(fillFrom.p, V.set(0, 0, 0), x);
        card.quaternion.slerpQuaternions(fillFrom.q, camera.quaternion, x);
        const sx = fillFrom.s.x + ((A * 1.04) / CW - fillFrom.s.x) * x, sy = fillFrom.s.y + (1.04 / CH - fillFrom.s.y) * x;
        card.scale.set(sx, sy, fillFrom.s.z);
        E.cardFlat = 1 - x;
        crop(sx, sy);
      }
    }
    if (tau >= seq.fillEnd && onEnter && !entered) { entered = true; seq.endAt = tau + 0.8; onEnter(); }
  }

  // ---- hands on -----------------------------------------------------------
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), plane = new THREE.Plane(), camDir = new THREE.Vector3();
  const pointers = new Map();
  let drag = null;                       // { mode: spin | pan | cord, id, x, y, x0, y0, t, moved, at }
  let clickAfter = false;                // the cord came undone in the user's hands
  const toScreen = (x, y, z) => { V.set(x, y, z).project(camera); return [(V.x + 1) / 2 * vw, (1 - V.y) / 2 * vh]; };
  function cordAt(x, y, touch) {
    const P = E.rope.P, lim = (touch ? 30 : 20) ** 2;
    let best = -1, bd = lim;
    for (let i = 1; i < M; i++) {
      const [sx, sy] = toScreen(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]);
      const d = (sx - x) ** 2 + (sy - y) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }
  function onEnvelope(x, y) {
    ndc.set((x / vw) * 2 - 1, 1 - (y / vh) * 2);
    ray.setFromCamera(ndc, camera);
    return ray.intersectObjects(E.solid, false).length > 0;
  }
  function fingerAt(x, y) {
    ndc.set((x / vw) * 2 - 1, 1 - (y / vh) * 2);
    ray.setFromCamera(ndc, camera);
    const hit = ray.ray.intersectPlane(plane, V);
    return hit ? [hit.x, hit.y, hit.z] : null;
  }
  function dropDrag() {
    if (drag?.mode === "cord") E.letGo();
    drag = null; ctl.spin = ctl.pan = false;
    intro.classList.remove("is-dragging");
  }
  const local = (e) => { const r = intro.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };

  function onDown(e) {
    if (seq.on || (e.pointerType === "mouse" && e.button > 2)) return;
    const [x, y] = local(e);
    pointers.set(e.pointerId, [x, y]);
    try { intro.setPointerCapture(e.pointerId); } catch {}
    if (pointers.size >= 2) {
      // two fingers: move it
      dropDrag();
      const pts = [...pointers.values()];
      drag = { mode: "pan", x: (pts[0][0] + pts[1][0]) / 2, y: (pts[0][1] + pts[1][1]) / 2, moved: true };
      ctl.pan = true;
      return;
    }
    const touch = e.pointerType !== "mouse";
    const over = onEnvelope(x, y);
    const c = cordAt(x, y, touch);
    drag = { id: e.pointerId, x, y, x0: x, y0: y, t: e.timeStamp, moved: false, over: over || c >= 0, mode: "spin" };
    if (c >= 0) {
      drag.mode = "cord";
      const P = E.rope.P;
      camera.getWorldDirection(camDir);
      plane.setFromNormalAndCoplanarPoint(camDir, V.set(P[c * 3], P[c * 3 + 1], P[c * 3 + 2]));
      E.grab(c, [P[c * 3], P[c * 3 + 1], P[c * 3 + 2]]);
    } else if (over || e.button === 2 || e.shiftKey) {
      drag.mode = "pan"; ctl.pan = true; ctl.pvx = ctl.pvy = 0;    // on the letter: you carry it about
    } else ctl.spin = true;                                        // off it: you turn it
    intro.classList.add("is-dragging");
  }

  function onMove(e) {
    if (!pointers.has(e.pointerId) || !drag) return;
    const [x, y] = local(e);
    pointers.set(e.pointerId, [x, y]);
    if (drag.mode === "pan" && pointers.size >= 2) {
      const pts = [...pointers.values()];
      const mx = (pts[0][0] + pts[1][0]) / 2, my = (pts[0][1] + pts[1][1]) / 2;
      ctl.px += (mx - drag.x) / vh; ctl.py -= (my - drag.y) / vh;
      drag.x = mx; drag.y = my;
      return;
    }
    if (e.pointerId !== drag.id) return;
    const dx = x - drag.x, dy = y - drag.y, dt = Math.max((e.timeStamp - drag.t) / 1000, 1 / 240);
    drag.x = x; drag.y = y; drag.t = e.timeStamp;
    if (Math.hypot(x - drag.x0, y - drag.y0) > 6) drag.moved = true;
    if (drag.mode === "spin") {
      const dyaw = (dx / vh) * 3.2;
      ctl.yaw += dyaw;
      ctl.yawV = ctl.yawV * 0.5 + Math.max(-14, Math.min(14, dyaw / dt)) * 0.5;
      const dp = (dy / vh) * 2.6;
      ctl.pitch = Math.max(-1.1, Math.min(1.1, ctl.pitch + dp));
      ctl.pitchV = ctl.pitchV * 0.5 + Math.max(-8, Math.min(8, dp / dt)) * 0.5;
    } else if (drag.mode === "pan") {
      ctl.px += dx / vh; ctl.py -= dy / vh;
      ctl.pvx = ctl.pvx * 0.5 + (dx / vh / dt) * 0.5; ctl.pvy = ctl.pvy * 0.5 - (dy / vh / dt) * 0.5;
    } else if (drag.mode === "cord") {
      const f = fingerAt(x, y);
      if (f) E.pull(f);
      if (seq.U >= 0) clickAfter = true;
    }
  }

  function onUp(e) {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (!drag) return;
    if (drag.mode === "pan" && pointers.size === 1) {
      // one finger left: carry on moving it with that one
      const [[id, [x, y]]] = [...pointers.entries()];
      drag = { id, x, y, x0: x, y0: y, t: e.timeStamp, moved: true, mode: "pan" };
      return;
    }
    if (e.pointerId !== drag.id && drag.mode !== "pan") return;
    const tap = !drag.moved && drag.over && e.timeStamp - drag.t < 700 && e.type === "pointerup";
    const wasCord = drag.mode === "cord";
    if (ctl.spin && e.timeStamp - drag.t > 80) ctl.yawV *= 0.3; // a pause before letting go kills the fling
    dropDrag();
    pointers.clear();
    // tell main.js: the tap opens it; so does the cord, once it's undone
    if (tap || (wasCord && seq.U >= 0) || clickAfter) { clickAfter = false; button.click(); }
  }
  // the pointer's own clicks are handled above; the keyboard's go through
  const onClick = (e) => { if (e.isTrusted && e.detail > 0) { e.stopPropagation(); e.preventDefault(); } };
  const onMenu = (e) => e.preventDefault();
  intro.addEventListener("pointerdown", onDown);
  intro.addEventListener("pointermove", onMove);
  intro.addEventListener("pointerup", onUp);
  intro.addEventListener("pointercancel", onUp);
  intro.addEventListener("click", onClick, true);
  intro.addEventListener("contextmenu", onMenu);

  // ---- loop -----------------------------------------------------------
  const H_STEP = 1 / 240;
  let raf = 0, last = performance.now(), acc = 0, frozen = false;
  function draw() {
    E.place();
    sun.target.position.copy(E.env.position);
    sun.position.copy(E.env.position).addScaledVector(SUN, 1.25);
    renderer.setRenderTarget(target);
    renderer.setClearColor(CLEAR, 0);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.render(postScene, postCam);
  }
  function tick() {
    tau += H_STEP;
    hold(H_STEP); pose();
    if (seq.on || E.rope.off) opening(H_STEP);
    E.step(H_STEP);
  }
  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (frozen) return;
    acc += Math.min((now - last) / 1000, 1 / 8);
    last = now;
    while (acc >= H_STEP) { tick(); acc -= H_STEP; }
    draw();
    if (entered && tau > seq.endAt) stop();
  }
  function stop() {
    cancelAnimationFrame(raf);
    removeEventListener("resize", onResize);
    intro.removeEventListener("pointerdown", onDown);
    intro.removeEventListener("pointermove", onMove);
    intro.removeEventListener("pointerup", onUp);
    intro.removeEventListener("pointercancel", onUp);
    intro.removeEventListener("click", onClick, true);
    intro.removeEventListener("contextmenu", onMenu);
    intro.classList.remove("is-dragging");
    E.dispose();
    cardMat.dispose(); cardTex.dispose(); sharpTex.dispose(); target.depthTexture.dispose();
    target.dispose();
    renderer.dispose();
    canvas.remove();
  }
  let resizeTimer = 0;
  const onResize = () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(build, 150); };

  function resetAll() {
    tau = 0; fA = 1;
    Object.assign(ctl, { yaw: 0, yawV: OMEGA, pitch: 0, pitchV: 0, px: 0, py: 0, pvx: 0, pvy: 0, tx: 0, ty: 0, spin: false, pan: false });
    face.on = false;
    Object.assign(fall, { on: false, x: 0, y: 0, z: 0, vy: 0, rx: 0, vrx: 0, rz: 0, vrz: 0 });
    Object.assign(seq, { on: false, auto: null, U: -1 });
    entered = false;
    post.uniforms.uBloom.value = post.uniforms.uSharp.value = 0;
    if (E.cardFree) { E.env.add(card); card.quaternion.identity(); card.scale.setScalar(1); card.position.set(0, CY, 0); crop(); }
    E.cardFree = false; E.cardSlide = 0; E.cardFlat = 1;
    pose(); E.reset();
  }

  build();
  resetAll();
  for (let i = 0; i < 240; i++) tick();                       // let the cord's end settle first
  intro.appendChild(canvas);
  draw();
  canvas.getBoundingClientRect();
  intro.classList.add("is-3d");
  const live = () => intro.classList.add("is-live");
  canvas.addEventListener("transitionend", live, { once: true });
  addEventListener("resize", onResize);
  raf = requestAnimationFrame(frame);

  window.__envelope = {
    open(cb) {
      onEnter = cb;
      startTap();
      canvas.style.transition = "none"; canvas.style.opacity = "1"; live();
    },
    // for checking frames: the float at `at` seconds, or the opening t seconds after a tap at `at`
    preview(at, t = -1) {
      frozen = true; resetAll();
      while (tau < at) tick();
      if (t >= 0) { const t0 = tau; startTap(); while (tau < t0 + t) tick(); }
      draw();
    },
    // for checking the hands: spin, or pull the cord's end to a screen point
    sim: { tick: (n = 1) => { for (let i = 0; i < n; i++) tick(); draw(); }, ctl, grab: (i) => { const P = E.rope.P; camera.getWorldDirection(camDir); plane.setFromNormalAndCoplanarPoint(camDir, V.set(P[i * 3], P[i * 3 + 1], P[i * 3 + 2])); E.grab(i, [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]); }, pullTo: (x, y) => { const f = fingerAt(x, y); if (f) E.pull(f); }, letGo: () => E.letGo(), rope: E.rope, seq, freeze: (v) => { frozen = v; } },
  };
}

// ---------------------------------------------------------------------------
// The ink pass: paper, its faint grid and dust, and the dots.

const POST = /* glsl */ `
precision highp float;
uniform sampler2D tG, tCard, tSharp;
uniform vec2 uRes;
uniform float uDpr, uExp, uBloom, uSharp;
varying vec2 vUv;

float h12(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float vn(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h12(i), h12(i + vec2(1, 0)), f.x), mix(h12(i + vec2(0, 1)), h12(i + vec2(1, 1)), f.x), f.y);
}

void main() {
  vec2 css = gl_FragCoord.xy / uDpr;
  vec2 size = uRes / uDpr;

  // the sheet: off-white, faintly mottled
  vec3 paper = vec3(0.941, 0.949, 0.937);
  paper *= 0.989 + 0.016 * (vn(css / 230.0) * 0.6 + vn(css / 70.0) * 0.4);

  // dust
  float dust = step(0.99935, h12(floor(css) + 91.0));
  paper = mix(paper, vec3(0.3), dust * 0.45);

  // the object: lighter surfaces take fewer dots, a soft spray past its outline
  vec4 G = texture2D(tG, vUv);
  // the card: the home page, first in ink like everything else, then its
  // colour bleeding through from the middle like ink dropped in water, a
  // darker tide line at its front, and last coming into focus
  if (G.b > 0.5) {
    vec2 uv = G.rg;
    vec3 soft = texture2D(tCard, uv).rgb;
    vec3 col = mix(soft, texture2D(tSharp, uv).rgb, uSharp);
    float l = dot(soft, vec3(0.2126, 0.7152, 0.0722));
    float pd = 0.04 + 0.92 * pow(clamp((1.0 - l) * 1.25 - 0.05, 0.0, 1.0), 1.15);
    vec3 inked = mix(paper, vec3(0.085, 0.085, 0.08), step(h12(gl_FragCoord.xy + 3.0), pd) * 0.94);
    float f = length(uv - 0.5) * 1.25 + 0.34 * (vn(uv * 4.0) - 0.5) + 0.14 * (vn(uv * 15.0) - 0.5) + 0.05 * (vn(uv * 46.0) - 0.5);
    float b = uBloom * 1.35 - 0.1;
    float m = 1.0 - smoothstep(b - 0.035, b + 0.005, f);
    float tide = exp(-pow((f - b + 0.02) / 0.028, 2.0)) * step(0.001, uBloom) * (1.0 - uSharp);
    col *= 1.0 - 0.3 * tide;
    gl_FragColor = vec4(mix(inked, col, m), 1.0);
    return;
  }
  vec2 tx = 1.0 / uRes;
  float r = 2.2 * uDpr, ab = 0.0;
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.785398;
    ab += texture2D(tG, vUv + vec2(cos(a), sin(a)) * r * tx).a;
  }
  ab *= 0.125;
  float lum = pow(clamp(G.r * uExp, 0.0, 1.0), 0.4545);
  float d = 1.0 - lum;
  float p = 0.03 + 0.97 * pow(clamp((d - 0.04) / 0.86, 0.0, 1.0), 1.3);
  p = min(1.0, p + (1.0 - ab) * 0.55);
  float inkIn = G.a * step(G.g, p);
  float inkOut = (1.0 - G.a) * step(h12(gl_FragCoord.xy + 7.0), ab * 0.4);
  float k = max(inkIn, inkOut);
  gl_FragColor = vec4(mix(paper, vec3(0.085, 0.085, 0.08), k * 0.94), 1.0);
}`;

// A lit material that writes, instead of its colour, its brightness and a
// random number fixed to the surface (from the "rest" attribute: where that
// point of the surface sits when nothing has moved).
function inkify(mat, cell) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uCell = cell;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec3 rest;\nvarying vec3 vRest;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvRest = rest;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>
uniform float uCell;
varying vec3 vRest;
float inkHash(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }`)
      .replace("#include <dithering_fragment>", `#include <dithering_fragment>
float inkLum = dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722));
inkLum *= mix(0.5, 1.0, pow(clamp(abs(dot(normal, normalize(vViewPosition))), 0.0, 1.0), 0.6));
gl_FragColor = vec4(inkLum, inkHash(floor(vRest / uCell) + 0.5), 0.0, 1.0);`);
  };
  mat.customProgramCacheKey = () => "ink";
  return mat;
}
const withRest = (geo) => (geo.setAttribute("rest", geo.attributes.position.clone()), geo);


// ---------------------------------------------------------------------------
// The envelope.

function envelope({ gltf, ink, renderer }) {
  const rand = mulberry(7);
  const disposables = [];
  const keep = (x) => (disposables.push(x), x);
  const env = new THREE.Group();
  const aniso = renderer.capabilities.getMaxAnisotropy();
  const tex = (c) => { const t = keep(new THREE.CanvasTexture(c)); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = aniso; return t; };
  const fibre = keep(normalMap(512, mulberry(3)));
  fibre.wrapS = fibre.wrapT = THREE.RepeatWrapping;
  fibre.repeat.set(3, 3 * EH / EW);
  const paper = (map, extra = {}) => ink(keep(new THREE.MeshStandardMaterial({
    map, normalMap: fibre, normalScale: new THREE.Vector2(0.35, 0.35), roughness: 0.92, metalness: 0, ...extra,
  })));
  const sheetFor = (w) => {
    const h = Math.round(w * EH / EW);
    return { w, h, X: (x) => (x / EW + 0.5) * w, Y: (y) => (0.5 - y / EH) * h, k: w / EW };
  };
  const PAPER = "#ebe8e0";

  // ---- its shape: two sheets folded round a card. Thin at the folded edges,
  // swelling over the card, a step where the card ends, a bow from being
  // handled and the soft ripples paper picks up in the post.
  const ripples = Array.from({ length: 6 }, () => [rand() * Math.PI, 7 + rand() * 12, rand() * 6.3, 0.00025 + rand() * 0.00035]);
  function bow(x, y) {
    let z = 0.02 * (x / (EW / 2)) ** 2 + 0.009 * (y / (EH / 2)) ** 2 - 0.006;
    for (const [a, f, ph, amp] of ripples) z += amp * Math.sin((x * Math.cos(a) + y * Math.sin(a)) * f + ph);
    return z;
  }
  function thick(x, y) {
    const din = Math.min(CW / 2 - Math.abs(x), y - (CY - CH / 2), CY + CH / 2 - y);
    const plate = sstep(-0.03, 0.012, din);
    const u = x / (CW / 2), v = (y - CY) / (CH / 2);
    const pillow = Math.sqrt(Math.max(1 - u * u, 0) * Math.max(1 - v * v, 0));
    const edge = sstep(0, 0.02, Math.min(EW / 2 - Math.abs(x), EH / 2 - Math.abs(y)));
    return 0.0012 + edge * plate * (0.0045 + 0.0075 * pillow);
  }
  const backZ = (x, y) => thick(x, y) + bow(x, y);
  const frontZ = (x, y) => -thick(x, y) + bow(x, y);

  // ---- the body: its back with a centre seam and a bottom fold
  const BK = sheetFor(1024);
  const backC = sheet(BK.w, BK.h, PAPER, rand, 9, 500);
  {
    const g = backC.getContext("2d"), { X, Y } = BK, px = BK.k * 0.0012;
    // the centre seam: the right panel laps over the left
    const sx = X(0.034);
    g.fillStyle = "rgba(255,255,255,0.16)"; g.fillRect(sx, Y(BACK_TOP), BK.w - sx, BK.h);
    g.save(); g.filter = `blur(${px * 2}px)`; g.fillStyle = "rgba(60,54,40,0.55)"; g.fillRect(sx - px * 3, 0, px * 3, BK.h); g.restore();
    g.fillStyle = "rgba(255,255,255,0.8)"; g.fillRect(sx, 0, px, BK.h);
    // the bottom fold
    const bf = Y(-EH / 2 + 0.11);
    g.fillStyle = "rgba(255,255,255,0.14)"; g.fillRect(0, bf, BK.w, BK.h - bf);
    g.save(); g.filter = `blur(${px * 2}px)`; g.fillStyle = "rgba(60,54,40,0.5)"; g.fillRect(0, bf - px * 3, BK.w, px * 3); g.restore();
    g.fillStyle = "rgba(255,255,255,0.8)"; g.fillRect(0, bf, BK.w, px);
    // the mouth: inside, in shadow
    const grad = g.createLinearGradient(0, 0, 0, Y(BACK_TOP));
    grad.addColorStop(0, "rgba(40,36,28,0.55)"); grad.addColorStop(1, "rgba(40,36,28,0.8)");
    g.fillStyle = grad; g.fillRect(0, 0, BK.w, Y(BACK_TOP));
    g.fillStyle = "rgba(255,255,255,0.85)"; g.fillRect(0, Y(BACK_TOP), BK.w, px * 1.2);
    edgeWear(g, BK.w, BK.h, rand);
  }
  const frontC = sheet(BK.w, BK.h, PAPER, rand, 9, 500);
  edgeWear(frontC.getContext("2d"), BK.w, BK.h, rand);
  const sideC = sheet(64, 64, "#e2ded4", rand, 8, 0);

  const bodyGeo = keep(new THREE.BoxGeometry(EW, EH, 1, 42, 60, 1));
  {
    const pos = bodyGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i);
      pos.setZ(i, Math.sign(pos.getZ(i)) * thick(x, y) + bow(x, y));
    }
    bodyGeo.computeVertexNormals();
  }
  withRest(bodyGeo);
  const sideMat = paper(tex(sideC));
  const body = new THREE.Mesh(bodyGeo, [sideMat, sideMat, sideMat, sideMat, paper(tex(backC)), paper(tex(frontC))]);
  body.castShadow = body.receiveShadow = true;
  env.add(body);

  // ---- the flap -----------------------------------------------------------
  const TAPER = 0.03, RC = 0.035;
  const flapHalf = (s) => {
    let h = EW / 2 - TAPER * (s / DF);
    const r0 = DF - RC;
    if (s > r0) h -= RC - Math.sqrt(Math.max(RC * RC - (s - r0) ** 2, 0));
    return Math.max(h, 0.002);
  };
  const outline = (g, S, inset = 0) => {
    g.beginPath();
    const steps = 48;
    for (let i = 0; i <= steps; i++) { const s = DF * i / steps; g.lineTo(S.X(-flapHalf(s) + inset), S.Y(HINGE - Math.min(s, DF - inset))); }
    for (let i = steps; i >= 0; i--) { const s = DF * i / steps; g.lineTo(S.X(flapHalf(s) - inset), S.Y(HINGE - Math.min(s, DF - inset))); }
    g.closePath();
  };
  const FO = sheetFor(1024);
  const flapC = sheet(FO.w, FO.h, PAPER, rand, 9, 500);
  {
    const g = flapC.getContext("2d");
    const grad = g.createLinearGradient(0, 0, 0, FO.k * 0.03);
    grad.addColorStop(0, "rgba(60,54,40,0.3)"); grad.addColorStop(1, "rgba(60,54,40,0)");
    g.fillStyle = grad; g.fillRect(0, 0, FO.w, FO.k * 0.03);       // the fold
    g.strokeStyle = "rgba(255,255,255,0.9)"; g.lineWidth = FO.k * 0.002;
    outline(g, FO, 0.004); g.stroke();                               // its pressed edge
    g.strokeStyle = "rgba(50,44,32,0.6)"; g.lineWidth = FO.k * 0.003;
    outline(g, FO, 0); g.stroke();                                   // and its cut edge, in shadow
  }
  const flapInC = sheet(FO.w / 2, FO.h / 2, "#e3dfd5", rand, 8, 150);
  {
    const S2 = sheetFor(FO.w / 2), g = flapInC.getContext("2d");
    g.save(); g.beginPath(); g.rect(0, 0, S2.w, S2.h); outline(g, S2, 0.03); g.clip("evenodd");
    g.fillStyle = "rgba(190,150,80,0.3)"; outline(g, S2, 0.004); g.fill();   // the band of gum
    g.restore();
  }

  const LF = DF, SEG = LF / N, FC = 40;
  const flapGeo = keep(new THREE.BufferGeometry());
  const fpos = new Float32Array((N + 1) * (FC + 1) * 3), fuv = new Float32Array((N + 1) * (FC + 1) * 2);
  const frest = new Float32Array((N + 1) * (FC + 1) * 3), fidx = [];
  const across = new Float32Array((N + 1) * (FC + 1));
  for (let j = 0; j <= N; j++) {
    const s = j * SEG, half = flapHalf(s);
    for (let i = 0; i <= FC; i++) {
      const x = (i / FC * 2 - 1) * half, k = j * (FC + 1) + i;
      across[k] = x;
      fuv[k * 2] = x / EW + 0.5;
      fuv[k * 2 + 1] = (HINGE - s) / EH + 0.5;
      frest[k * 3] = x; frest[k * 3 + 1] = HINGE - s; frest[k * 3 + 2] = LIFT;
      if (j < N && i < FC) { const a = k, b = k + 1, c = k + FC + 1, d = c + 1; fidx.push(a, c, b, b, c, d); }
    }
  }
  flapGeo.setAttribute("position", new THREE.BufferAttribute(fpos, 3));
  flapGeo.setAttribute("uv", new THREE.BufferAttribute(fuv, 2));
  flapGeo.setAttribute("rest", new THREE.BufferAttribute(frest, 3));
  flapGeo.setIndex(fidx);
  const flapOut = new THREE.Mesh(flapGeo, paper(tex(flapC), { side: THREE.FrontSide }));
  const flapIn = new THREE.Mesh(flapGeo, paper(tex(flapInC), { side: THREE.BackSide }));
  for (const m of [flapOut, flapIn]) { m.castShadow = m.receiveShadow = true; m.frustumCulled = false; env.add(m); }
  flapOut.customDepthMaterial = keep(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide }));

  // ---- the buttons: board discs on brass rivets ---------------------------
  const disc = keep(new THREE.CylinderGeometry(RB, RB * 0.97, 0.003, 48));
  disc.rotateX(Math.PI / 2);
  withRest(disc);
  const rivet = keep(new THREE.CylinderGeometry(0.0068, 0.0074, 0.0024, 24));
  rivet.rotateX(Math.PI / 2);
  withRest(rivet);
  const stem = keep(new THREE.CylinderGeometry(0.004, 0.004, 0.012, 12));
  stem.rotateX(Math.PI / 2);
  withRest(stem);
  const boardMat = ink(keep(new THREE.MeshStandardMaterial({ map: tex(boardTexture(rand)), roughness: 0.8, metalness: 0 })));
  const brassMat = ink(keep(new THREE.MeshStandardMaterial({ color: 0xc9ad6c, roughness: 0.32, metalness: 0.7 })));
  const makeButton = () => {
    const b = new THREE.Group();
    const d = new THREE.Mesh(disc, boardMat); d.position.z = DISC_Z;
    const r = new THREE.Mesh(rivet, brassMat); r.position.z = DISC_Z + 0.0025;
    const st = new THREE.Mesh(stem, brassMat); st.position.z = DISC_Z / 2;
    for (const m of [d, r, st]) { m.castShadow = m.receiveShadow = true; b.add(m); }
    return b;
  };
  const bottomButton = makeButton();
  const BZB = backZ(0, YB);
  bottomButton.position.set(0, YB, BZB);
  env.add(bottomButton);
  const TOP_ROW = Math.round((HINGE - YT) / SEG);
  const topOffY = -((HINGE - TOP_ROW * SEG) - YT);
  const topPivot = new THREE.Object3D();
  const topButton = makeButton();
  topButton.position.set(0, topOffY, 0);
  topPivot.add(topButton);
  env.add(topPivot);

  // ---- the wax seal, in relief, over the flap's edge right of the cord ----
  let sealSrc = null;
  gltf.scene.traverse((o) => { if (o.isMesh && !sealSrc) sealSrc = o; });
  const sealGeo = sealSrc.geometry;
  sealGeo.computeBoundingBox();
  const bb = sealGeo.boundingBox, size = new THREE.Vector3(), mid = new THREE.Vector3();
  bb.getSize(size); bb.getCenter(mid);
  sealGeo.translate(-mid.x, -mid.y, -bb.min.z);
  withRest(sealGeo);
  const sealK = SEAL / Math.max(size.x, size.y);
  const sealMat = sealSrc.material;
  sealMat.roughness = 0.3;
  sealMat.color.setScalar(3);                                 // lifted, so its relief reads in the dots
  if (sealMat.normalMap) sealMat.normalScale.multiplyScalar(2.5);
  ink(sealMat, sealK);
  const sealMesh = new THREE.Mesh(sealGeo, sealMat);
  sealMesh.scale.set(sealK, sealK, (SEAL_H / size.z));
  sealMesh.castShadow = sealMesh.receiveShadow = true;
  keep(sealGeo); keep(sealMat);
  const SEAL_ROW = Math.round((HINGE - (EDGE_Y + 0.03)) / SEG);
  const sealPivot = new THREE.Object3D();
  sealMesh.position.set(0, -((HINGE - SEAL_ROW * SEG) - SY), -0.0004);
  sealMesh.rotation.z = -0.18;
  sealPivot.add(sealMesh);
  env.add(sealPivot);
  // the wax over the flap's edge cracks when the flap is lifted: the seal is
  // drawn as two halves, split along a jagged line at the edge; the top half
  // rides up with the flap, the lower one stays on the envelope
  const ca = Math.cos(sealMesh.rotation.z), sa = Math.sin(sealMesh.rotation.z);
  const CRACK = /* glsl */ `
vec2 sp = vec2(${ca.toFixed(5)} * vRest.x - ${sa.toFixed(5)} * vRest.y, ${sa.toFixed(5)} * vRest.x + ${ca.toFixed(5)} * vRest.y) * ${sealK.toFixed(6)};
float crack = ${(EDGE_Y - SY).toFixed(5)} + 0.0045 * sin(sp.x * 140.0 + 0.7) + 0.0025 * sin(sp.x * 330.0 + 2.1) + 0.0012 * sign(sin(sp.x * 610.0));
if ((sp.y - crack) * uHalf < 0.0) discard;`;
  const halfMat = (sign, base) => {
    const prev = base.onBeforeCompile;
    base.onBeforeCompile = (sh, r) => {
      prev?.(sh, r);
      sh.uniforms.uHalf = { value: sign };
      if (!sh.vertexShader.includes("attribute vec3 rest;")) {
        sh.vertexShader = sh.vertexShader
          .replace("#include <common>", "#include <common>\nattribute vec3 rest;\nvarying vec3 vRest;")
          .replace("#include <begin_vertex>", "#include <begin_vertex>\nvRest = rest;");
        sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vRest;");
      }
      sh.fragmentShader = sh.fragmentShader
        .replace("#include <common>", "#include <common>\nuniform float uHalf;")
        .replace(/void main\(\) \{/, "void main() {\n" + CRACK);
    };
    base.customProgramCacheKey = () => "seal-half" + sign + (base.isMeshDepthMaterial ? "d" : "");
    base.side = THREE.DoubleSide;                          // the broken face shows the wax inside
    return base;
  };
  const sealMatB = sealMat.clone();
  ink(sealMatB, sealK);
  halfMat(1, sealMat); halfMat(-1, sealMatB);
  keep(sealMatB);
  const sealBot = new THREE.Mesh(sealGeo, sealMatB);
  sealBot.scale.copy(sealMesh.scale); sealBot.position.copy(sealMesh.position); sealBot.rotation.copy(sealMesh.rotation);
  sealBot.castShadow = sealBot.receiveShadow = true;
  for (const [m, sign] of [[sealMesh, 1], [sealBot, -1]]) {
    m.customDepthMaterial = keep(halfMat(sign, new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking })));
  }
  const sealPivotB = new THREE.Object3D();
  sealPivotB.add(sealBot);
  env.add(sealPivotB);
  let cracked = false;
  // and a few chips of wax that spring off as it goes
  const chipGeo = keep(withRest(new THREE.IcosahedronGeometry(1, 0)));
  const chipMat = ink(keep(new THREE.MeshStandardMaterial({ color: 0xc0574a, roughness: 0.35, metalness: 0 })), 0.01);
  const chips = Array.from({ length: 6 }, (_, i) => {
    const m = new THREE.Mesh(chipGeo, chipMat);
    m.castShadow = true; m.visible = false; m.frustumCulled = false;
    const r = mulberry(40 + i);
    return { m, v: new THREE.Vector3(), w: new THREE.Vector3(), sx: 0.005 + 0.007 * r(), sy: 0.004 + 0.005 * r(), sz: 0.002 + 0.002 * r(), x: (r() - 0.5) * SEAL * 0.8, r };
  });
  const qT = new THREE.Quaternion(), aT = new THREE.Vector3();
  function crack() {
    if (cracked) return;
    cracked = true;
    env.updateMatrixWorld(true);
    env.getWorldQuaternion(qT);
    const scene = env.parent;
    for (const c of chips) {
      c.m.visible = true;
      c.m.scale.set(c.sx, c.sy, c.sz).multiplyScalar(S);
      c.m.position.set(SX + c.x, EDGE_Y + 0.004 * Math.sin(c.x * 140), backZ(SX + c.x, EDGE_Y) + 0.006).applyMatrix4(env.matrixWorld);
      c.m.quaternion.copy(qT);
      scene.add(c.m);
      c.v.set((c.r() - 0.5) * 0.6, 0.3 + 0.6 * c.r(), 0.6 + 0.8 * c.r()).applyQuaternion(qT).multiplyScalar(S);
      c.w.set(c.r() - 0.5, c.r() - 0.5, c.r() - 0.5).multiplyScalar(30);
    }
  }
  function chipStep(h) {
    if (!cracked) return;
    for (const c of chips) {
      if (!c.m.visible) continue;
      c.v.y -= G_LOCAL * S * 0.6 * h;
      c.m.position.addScaledVector(c.v, h);
      const wl = c.w.length();
      c.m.quaternion.premultiply(qT.setFromAxisAngle(aT.copy(c.w).divideScalar(wl), wl * h));
      if (c.m.position.y < -2) c.m.visible = false;
    }
  }
  function crackReset() {
    cracked = false;
    for (const c of chips) { c.m.visible = false; c.m.removeFromParent(); }
  }

  // ---- flap simulation (position based, along its depth) ------------------
  const p = new Float32Array((N + 1) * 2), q = new Float32Array((N + 1) * 2);
  const sim = { LF, pin: null, lag: 0, open: false, gu: -1, gz: 0 };
  const floor = (u) => (u < 0 ? 0 : -1);
  function flapReset() { for (let i = 0; i <= N; i++) { p[i * 2] = q[i * 2] = -i * SEG; p[i * 2 + 1] = q[i * 2 + 1] = 0; } sim.pin = null; sim.open = false; sim.lag = 0; }
  function link(a, b, len, k) {
    const du = p[b * 2] - p[a * 2], dz = p[b * 2 + 1] - p[a * 2 + 1];
    const d = Math.hypot(du, dz) || 1e-6, e = ((d - len) / d) * k;
    if (a === 0) { p[b * 2] -= du * e; p[b * 2 + 1] -= dz * e; return; }
    p[a * 2] += du * e * 0.5; p[a * 2 + 1] += dz * e * 0.5;
    p[b * 2] -= du * e * 0.5; p[b * 2 + 1] -= dz * e * 0.5;
  }
  function flapStep(h) {
    if (!sim.open) return;
    const gu = sim.gu * G_LOCAL * 0.3 * h * h, gz = sim.gz * G_LOCAL * 0.3 * h * h;
    for (let i = 1; i <= N; i++) {
      const u = p[i * 2], z = p[i * 2 + 1];
      const vu = (u - q[i * 2]) * 0.99, vz = (z - q[i * 2 + 1]) * 0.99;
      q[i * 2] = u; q[i * 2 + 1] = z;
      p[i * 2] = u + vu + gu;
      p[i * 2 + 1] = z + vz + gz;
    }
    for (let it = 0; it < 12; it++) {
      const pin = sim.pin;
      if (pin) {
        const w = pin.w;
        p[N * 2] += (pin.u - p[N * 2]) * w;
        p[N * 2 + 1] += (pin.z - p[N * 2 + 1]) * w;
        const du = pin.u - p[(N - 1) * 2], dz = pin.z - p[(N - 1) * 2 + 1], d = Math.hypot(du, dz) || 1;
        p[(N - 1) * 2] += (pin.u - (du / d) * SEG - p[(N - 1) * 2]) * w * 0.5;
        p[(N - 1) * 2 + 1] += (pin.z - (dz / d) * SEG - p[(N - 1) * 2 + 1]) * w * 0.5;
      }
      for (let i = 0; i < N; i++) link(i, i + 1, SEG, 1);
      for (let i = 1; i < N; i++) link(i - 1, i + 1, 2 * SEG, 0.4);
      for (let i = 2; i < N - 1; i++) link(i - 2, i + 2, 4 * SEG, 0.1);
      for (let i = 1; i <= N; i++) { const f = floor(p[i * 2]); if (p[i * 2 + 1] < f) { p[i * 2 + 1] = f; q[i * 2 + 1] += (f - q[i * 2 + 1]) * 0.6; } }
    }
  }
  // a point on the flap: row j, across x; the corners lag the middle, and the
  // paper keeps a little curl at its edge and corners
  const flapPoint = (j, x) => {
    const half = EW / 2, f = 1 - sim.lag * (x / half) ** 2, ru = -j * SEG, a = j / N;
    const curl = 0.0035 * a ** 3 + 0.003 * (x / flapHalf(j * SEG)) ** 4 * a ** 2;
    const zb = backZ(x, HINGE + ru) + LIFT;
    return [HINGE + ru + (p[j * 2] - ru) * f, zb + p[j * 2 + 1] * f + curl];
  };
  const pinTo = (obj, j, x) => {
    const [y, z] = flapPoint(j, x), [y1, z1] = flapPoint(j + 1, x);
    const tu = y1 - y, tz = z1 - z, tl = Math.hypot(tu, tz) || 1;
    obj.position.set(x, y, z);
    obj.rotation.x = Math.atan2(-tz / tl, -tu / tl);
    obj.rotation.y = -Math.atan((flapPoint(j, x + 0.01)[1] - flapPoint(j, x - 0.01)[1]) / 0.02);
  };

  // ---- the card inside, bent to the envelope until it is drawn out ---------
  const cardGeo = keep(new THREE.PlaneGeometry(CW, CH, 14, 30));
  const cpos = cardGeo.attributes.position, cz = new Float32Array(cpos.count);

  // ---- the cord: tied under the lower button, wound three times in a figure
  // of eight round both stems, under their discs, its end hanging loose.
  // All of it is simulated: it stays wound because the stems and discs hold
  // it, and comes off only when its end is taken round the top button.
  const flapTop = (x, y) => y > EDGE_Y && Math.abs(x) < flapHalf(Math.min(HINGE - y, DF));
  const onWax = (x, y) => (x - SX) ** 2 + (y - SY) ** 2 < (SEAL * 0.42) ** 2;
  function surfClosed(x, y) {
    if (onWax(x, y)) return backZ(x, y) + LIFT + SEAL_H * 0.8;
    return flapTop(x, y) ? backZ(x, y) + LIFT + 0.0035 * ((HINGE - y) / DF) ** 3 : backZ(x, y);
  }
  function surfOpen(x, y) { return y < BACK_TOP ? backZ(x, y) : y < HINGE ? 0 : -9; }
  const STEM = RB * 0.72;        // what the cord winds round: the rivet's collar, close under the disc's rim
  const rope = (() => {
    const pts = [];
    const z0 = (x, y) => surfClosed(x, y) + RR;
    const add = (x, y, z) => pts.push([x, y, z ?? z0(x, y)]);
    const arc = (cy, r, a0, a1) => {
      const n = Math.max(6, Math.ceil(Math.abs(a1 - a0) * r / 0.0012));
      for (let i = 1; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; add(r * Math.cos(a), cy + r * Math.sin(a)); }
    };
    const line = (x1, y1, wob) => {
      const [x0, y0] = pts[pts.length - 1], n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 0.0015);
      for (let i = 1; i <= n; i++) { const t = i / n; add(x0 + (x1 - x0) * t + wob * Math.sin(Math.PI * t), y0 + (y1 - y0) * t); }
    };
    // tied on under the lower disc
    add(STEM + RR, YB);
    let r = STEM + RR;
    for (let w = 0; w < 3; w++) {
      r = STEM + RR * (1.1 + 1.9 * w);                   // each turn lies outside the last, the outer ones past the rim
      const wob = 0.002 * (w - 1);
      line(-r, YT, wob);                                    // up across the middle,
      arc(YT, r, Math.PI, 0);                               // over the top of the upper stem,
      line(-r, YB, -wob);                                   // down across the middle,
      arc(YB, r, Math.PI, 2 * Math.PI);                     // under the lower stem
    }
    r += RR * 1.7;
    line(-r, YT, 0.003);
    arc(YT, r, Math.PI, -Math.PI / 2);                     // a last half turn and a bit round the top
    // and the end, falling loose over the lower button and below the envelope
    const tail = [[0.004, YT - 0.06], [0.006, YB + RB], [0.008, YB - RB], [0.0, YB - 0.12], [-0.012, YB - 0.22], [-0.004, YB - 0.3]];
    for (const [x, y] of tail) {
      const onDisc = Math.abs(y - YB) <= RB;
      const [x0, y0] = pts[pts.length - 1], n = Math.ceil(Math.hypot(x - x0, y - y0) / 0.0015);
      for (let i = 1; i <= n; i++) {
        const t = i / n, xx = x0 + (x - x0) * t, yy = y0 + (y - y0) * t;
        add(xx, yy, Math.abs(yy - YB) < RB + 0.004 ? backZ(xx, YB) + DISC_Z + 0.004 + RR : yy < -EH / 2 ? backZ(0, -EH / 2) + 0.02 : undefined);
      }
    }
    // even steps along it
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]));
    const L = cum[cum.length - 1], seg = L / (M - 1), path = new Float32Array(M * 3);
    for (let i = 0, j = 0; i < M; i++) {
      const s = i * seg;
      while (j < cum.length - 2 && cum[j + 1] < s) j++;
      const a = (s - cum[j]) / (cum[j + 1] - cum[j] || 1);
      for (let c = 0; c < 3; c++) path[i * 3 + c] = pts[j][c] + (pts[j + 1][c] - pts[j][c]) * a;
    }
    return {
      path, seg, P: new Float32Array(M * 3), Q: new Float32Array(M * 3), side: new Int8Array(M),
      g: -1, finger: null, fx: [0, 0, 0], closed: true, off: false, clear: 0, release: 0,
      end() { const P = this.P, o = (M - 1) * 3; return [P[o], P[o + 1], P[o + 2]]; },
    };
  })();

  // envelope space ↔ world, for the cord, which lives in the world
  const Mw = new THREE.Matrix4(), Mi = new THREE.Matrix4(), Mp = new THREE.Matrix4(), V = new THREE.Vector3();
  const toWorld = (x, y, z, out, o) => { V.set(x, y, z).applyMatrix4(Mw); out[o] = V.x; out[o + 1] = V.y; out[o + 2] = V.z; };
  let S = 0.4;                                                // the envelope's scale
  function ropeReset() {
    Mw.copy(env.matrixWorld); Mi.copy(Mw).invert(); Mp.copy(Mw);
    for (let i = 0; i < M; i++) toWorld(rope.path[i * 3], rope.path[i * 3 + 1], rope.path[i * 3 + 2], rope.P, i * 3);
    rope.Q.set(rope.P); rope.side.fill(1);
    Object.assign(rope, { g: -1, finger: null, closed: true, off: false, clear: 0, release: 0, auto: false });
  }
  function ropeLink(a, b, len, k, wa, wb) {
    const P = rope.P, ws = wa + wb;
    if (!ws) return;
    const dx = P[b * 3] - P[a * 3], dy = P[b * 3 + 1] - P[a * 3 + 1], dz = P[b * 3 + 2] - P[a * 3 + 2];
    const d = Math.hypot(dx, dy, dz) || 1e-6, e = ((d - len) / d) * k / ws;
    P[a * 3] += dx * e * wa; P[a * 3 + 1] += dy * e * wa; P[a * 3 + 2] += dz * e * wa;
    P[b * 3] -= dx * e * wb; P[b * 3 + 1] -= dy * e * wb; P[b * 3 + 2] -= dz * e * wb;
  }
  // a button, in envelope space: the cord goes under its disc and round its
  // stem, or over the top of it, never through
  const DT = 0.0015 + 0.0012;                                 // half the disc, and the rivet's dome
  function aroundButton(b, l) {
    const dx = l[0] - b[0], dy = l[1] - b[1], hz = l[2] - b[2], r = Math.hypot(dx, dy) || 1e-6;
    if (r > RB + RR || hz < 0 || hz > DISC_Z + DT + RR) return false;
    const up = DISC_Z + DT + RR - hz, down = hz - (DISC_Z - 0.0015 - RR), out = RB + RR - r;
    if (up > 0 && down > 0) {
      if (out < up && out < down) { l[0] = b[0] + dx / r * (RB + RR); l[1] = b[1] + dy / r * (RB + RR); }
      else if (up < down) l[2] += up; else l[2] -= down;
      return true;
    }
    if (hz < DISC_Z && r < STEM + RR) { l[0] = b[0] + dx / r * (STEM + RR); l[1] = b[1] + dy / r * (STEM + RR); return true; }
    return false;
  }
  const BTN_B = [0, YB, BZB], BTN_T = [0, YT, backZ(0, YT) + LIFT], L3 = [0, 0, 0];
  const NSUB = 3;
  // the cord in the envelope's space, for its collisions
  const LX = new Float64Array(M * 3);
  // the stems, against whole stretches of cord (a stretch is longer than a
  // stem is thick, so testing only its ends would let it pass through)
  function stems(wt) {
    for (const b of [BTN_B, BTN_T]) {
      // the top button lets go of it bit by bit as it is worked off
      const R0 = (STEM + RR) * (b === BTN_T ? 1 - rope.release : 1), reach = (rope.seg + R0) ** 2;
      if (b === BTN_T && (!rope.closed || R0 < RR)) continue;
      for (let i = 0; i < M - 1; i++) {
        const o = i * 3, q = o + 3;
        const ax = LX[o] - b[0], ay = LX[o + 1] - b[1], bx = LX[q] - b[0], by = LX[q + 1] - b[1];
        if (Math.min(ax * ax + ay * ay, bx * bx + by * by) > reach) continue;
        if (Math.min(LX[o + 2], LX[q + 2]) - b[2] > DISC_Z) continue;     // over the disc: not round the stem
        const dx = bx - ax, dy = by - ay, ll = dx * dx + dy * dy || 1e-12;
        const t = clamp01(-(ax * dx + ay * dy) / ll), cx = ax + dx * t, cy = ay + dy * t, d = Math.hypot(cx, cy);
        if (d >= R0) continue;
        let nx, ny;
        if (d > 1e-9) { nx = cx / d; ny = cy / d; } else { const l = Math.sqrt(ll); nx = -dy / l; ny = dx / l; }
        const wa = wt(i), wb = wt(i + 1), den = wa * (1 - t) ** 2 + wb * t * t;
        if (!den) continue;
        const lam = (R0 - d) / den;
        LX[o] += nx * wa * (1 - t) * lam; LX[o + 1] += ny * wa * (1 - t) * lam;
        LX[q] += nx * wb * t * lam; LX[q + 1] += ny * wb * t * lam;
      }
    }
  }
  // keeps the cord out of the paper and the buttons; where it touches, the
  // paper's grip slows it relative to the paper (which may be moving)
  function collideAll(surf, wt) {
    const P = rope.P, Q = rope.Q, e = Mi.elements, w = Mw.elements, wp = Mp.elements;
    for (let i = 0; i < M; i++) {
      const X = P[i * 3], Y = P[i * 3 + 1], Zw = P[i * 3 + 2];
      LX[i * 3] = e[0] * X + e[4] * Y + e[8] * Zw + e[12];
      LX[i * 3 + 1] = e[1] * X + e[5] * Y + e[9] * Zw + e[13];
      LX[i * 3 + 2] = e[2] * X + e[6] * Y + e[10] * Zw + e[14];
    }
    stems(wt);
    for (let i = 1; i < M; i++) {
      L3[0] = LX[i * 3]; L3[1] = LX[i * 3 + 1]; L3[2] = LX[i * 3 + 2];
      const lx = L3[0], ly = L3[1], lz = L3[2];
      let touch = false;
      if (Math.abs(lx) > EW / 2 + RR || Math.abs(ly) > EH / 2 + RR) {
        rope.side[i] = lz > bow(lx, ly) ? 1 : -1;             // off the edge: remember which side it went
      } else {
        const top = surf(lx, ly) + RR, bottom = frontZ(lx, ly) - RR;
        if (lz >= top) rope.side[i] = 1;
        else if (lz <= bottom) rope.side[i] = -1;
        else L3[2] = rope.side[i] > 0 ? top : bottom;
        if (rope.side[i] > 0 && Math.abs(lx) < RB + RR) {
          if (aroundButton(BTN_B, L3)) touch = true;
          if (rope.closed && rope.release < 0.5 && aroundButton(BTN_T, L3)) touch = true;
        }
        touch = touch || L3[2] - top < RR * 0.6;
      }
      const x = L3[0], y = L3[1], z = L3[2];
      for (let c = 0; c < 3; c++) {
        const now = w[c] * x + w[4 + c] * y + w[8 + c] * z + w[12 + c];
        if (touch) {
          // the paper under it, and how far that moved this step: cotton grips it
          const was = wp[c] * x + wp[4 + c] * y + wp[8 + c] * z + wp[12 + c];
          const vs = (now - was) / NSUB, v = now - Q[i * 3 + c];
          Q[i * 3 + c] = now - (vs + (v - vs) * 0.4);
        }
        P[i * 3 + c] = now;
      }
    }
  }
  // the cord touching itself: turns lie beside and over each other
  const HS = 4096, head = new Int32Array(HS), next = new Int32Array(M);
  function selfCollide() {
    const P = rope.P, d0 = 2 * RR * S * 0.95, inv = 1 / d0;
    head.fill(-1);
    const key = (x, y, z) => ((x * 73856093) ^ (y * 19349663) ^ (z * 83492791)) & (HS - 1);
    for (let i = 0; i < M; i++) {
      const k = key(Math.floor(P[i * 3] * inv), Math.floor(P[i * 3 + 1] * inv), Math.floor(P[i * 3 + 2] * inv));
      next[i] = head[k]; head[k] = i;
    }
    for (let i = 1; i < M; i++) {
      const cx = Math.floor(P[i * 3] * inv), cy = Math.floor(P[i * 3 + 1] * inv), cz = Math.floor(P[i * 3 + 2] * inv);
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
        for (let j = head[key(cx + a, cy + b, cz + c)]; j >= 0; j = next[j]) {
          if (j <= i + 2 || j === rope.g) continue;
          const dx = P[j * 3] - P[i * 3], dy = P[j * 3 + 1] - P[i * 3 + 1], dz = P[j * 3 + 2] - P[i * 3 + 2];
          const d = Math.hypot(dx, dy, dz);
          if (d >= d0 || d < 1e-9) continue;
          const e = (d0 - d) / d * 0.5, wi = i === rope.g ? 0 : 1;
          P[i * 3] -= dx * e * wi; P[i * 3 + 1] -= dy * e * wi; P[i * 3 + 2] -= dz * e * wi;
          P[j * 3] += dx * e; P[j * 3 + 1] += dy * e; P[j * 3 + 2] += dz * e;
        }
      }
    }
  }
  // the cord: position based, in small steps so it stays the length it is
  // (no rubber), limp as cotton, damped only by the air
  function ropeStep(h) {
    const { P, Q, path } = rope, g = rope.g, hs = h / NSUB;
    const seg = rope.seg * S, grav = G_LOCAL * S * hs * hs, damp = Math.exp(-0.8 * hs);
    // tied on: the first stitch rides the envelope
    toWorld(path[0], path[1], path[2], P, 0);
    Q[0] = P[0]; Q[1] = P[1]; Q[2] = P[2];
    const surf = rope.closed ? surfClosed : surfOpen;
    const w = (i) => (i === 0 ? 0 : i === g ? 0.15 : 1);
    const f = rope.finger, kf = 1 - Math.exp(-hs * 40);
    for (let s = 0; s < NSUB; s++) {
      for (let i = 1; i < M; i++) {
        const o = i * 3;
        const vx = (P[o] - Q[o]) * damp, vy = (P[o + 1] - Q[o + 1]) * damp, vz = (P[o + 2] - Q[o + 2]) * damp;
        Q[o] = P[o]; Q[o + 1] = P[o + 1]; Q[o + 2] = P[o + 2];
        P[o] += vx; P[o + 1] += vy - grav; P[o + 2] += vz;
      }
      if (g >= 0) {
        // the hand: it draws its stitch after it, but the cord can hold it back
        const o = g * 3, fx = rope.fx;
        for (let c = 0; c < 3; c++) { fx[c] += (f[c] - fx[c]) * kf; P[o + c] += (fx[c] - P[o + c]) * 0.6; }
      }
      for (let it = 0; it < 1; it++) {
        for (let i = 0; i < M - 1; i++) ropeLink(i, i + 1, seg, 1, w(i), w(i + 1));
        for (let i = M - 2; i >= 0; i--) ropeLink(i, i + 1, seg, 1, w(i), w(i + 1));
      }
      for (let i = 0; i < M - 2; i++) ropeLink(i, i + 2, seg * 2, 0.04, w(i), w(i + 2));
      // never further from the knot than the cord is long
      for (let i = 2; i < M; i++) {
        const dx = P[i * 3] - P[0], dy = P[i * 3 + 1] - P[1], dz = P[i * 3 + 2] - P[2], d = Math.hypot(dx, dy, dz), lim = i * seg;
        if (d > lim) { const k = lim / d; P[i * 3] = P[0] + dx * k; P[i * 3 + 1] = P[1] + dy * k; P[i * 3 + 2] = P[2] + dz * k; }
      }
      collideAll(surf, w);
    }
    selfCollide();
    if (g >= 0 && rope.closed && !rope.auto) {
      // pulled against the button, it works its way off it
      const o = g * 3, lag = Math.hypot(f[0] - P[o], f[1] - P[o + 1], f[2] - P[o + 2]);
      if (lag > 0.03 * S) rope.release = Math.min(rope.release + h * 0.9, 1);
    }
    // off the top button once it has let go and the cord has left it
    if (rope.closed && !rope.off) {
      rope.clear = rope.release >= 1 ? rope.clear + h : 0;
      if (rope.clear > 0.12) rope.off = true;
    }
  }
  // settle it where it lies before anyone sees it
  function ropeSettle(seconds) { for (let t = 0; t < seconds; t += 1 / 240) ropeStep(1 / 240); }

  // the cord's mesh: a smooth cord swept through the particles, in world space
  const RS = 10, SUB = 3, NR = (M - 1) * SUB + 1;
  const ropeGeo = keep(new THREE.BufferGeometry());
  const rpos = new Float32Array(NR * (RS + 1) * 3), rnor = new Float32Array(NR * (RS + 1) * 3), rrest = new Float32Array(NR * (RS + 1) * 3), ridx = [];
  const C = new Float32Array(NR * 3);
  for (let i = 0; i < NR - 1; i++) for (let r = 0; r < RS; r++) {
    const a = i * (RS + 1) + r, b = a + 1, c = a + RS + 1, d = c + 1;
    ridx.push(a, b, c, b, d, c);
  }
  ropeGeo.setAttribute("position", new THREE.BufferAttribute(rpos, 3));
  ropeGeo.setAttribute("normal", new THREE.BufferAttribute(rnor, 3));
  ropeGeo.setAttribute("rest", new THREE.BufferAttribute(rrest, 3));
  ropeGeo.setIndex(ridx);
  const ropeMat = ink(keep(new THREE.MeshStandardMaterial({ color: 0x7d6c56, roughness: 0.9, metalness: 0 })), "world");
  // its three twisted strands, as light and shade spiralling along it
  const twist = { uRR: { value: 0.001 }, uLay: { value: 0.005 } };
  {
    const base = ropeMat.onBeforeCompile;
    ropeMat.onBeforeCompile = (sh, r) => {
      base(sh, r);
      Object.assign(sh.uniforms, twist);
      sh.fragmentShader = sh.fragmentShader
        .replace("uniform float uCell;", "uniform float uCell, uRR, uLay;")
        .replace("float inkLum = dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722));", `float inkLum = dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722));
float strand = fract(3.0 * vRest.y / (6.2832 * uRR) + vRest.x / uLay);
inkLum *= 0.62 + 0.38 * smoothstep(0.0, 0.4, strand) * smoothstep(1.0, 0.6, strand);`);
    };
    ropeMat.customProgramCacheKey = () => "ink-cord";
  }
  const ropeMesh = new THREE.Mesh(ropeGeo, ropeMat);
  ropeMesh.castShadow = ropeMesh.receiveShadow = true;
  ropeMesh.frustumCulled = false;
  function ropeRest() {
    const rr = RR * S;
    for (let i = 0; i < NR; i++) for (let r = 0; r <= RS; r++) {
      const k = i * (RS + 1) + r;
      rrest[k * 3] = (i / SUB) * rope.seg * S; rrest[k * 3 + 1] = (r % RS) / RS * Math.PI * 2 * rr; rrest[k * 3 + 2] = 0;
    }
    ropeGeo.attributes.rest.needsUpdate = true;
    twist.uRR.value = rr; twist.uLay.value = rr * 2 * 2.6;
  }
  const T_ = new THREE.Vector3(), N_ = new THREE.Vector3(), B_ = new THREE.Vector3(), up = new THREE.Vector3();
  function sweepRope() {
    const P = rope.P, rr = RR * S;
    // centre line: Catmull-Rom through the particles
    for (let i = 0; i < M - 1; i++) {
      const a = Math.max(i - 1, 0) * 3, b = i * 3, c = (i + 1) * 3, d = Math.min(i + 2, M - 1) * 3;
      for (let s = 0; s < SUB; s++) {
        const t = s / SUB, t2 = t * t, t3 = t2 * t, o = (i * SUB + s) * 3;
        for (let k = 0; k < 3; k++) {
          C[o + k] = 0.5 * (2 * P[b + k] + (-P[a + k] + P[c + k]) * t + (2 * P[a + k] - 5 * P[b + k] + 4 * P[c + k] - P[d + k]) * t2 + (-P[a + k] + 3 * P[b + k] - 3 * P[c + k] + P[d + k]) * t3);
        }
      }
    }
    for (let k = 0; k < 3; k++) C[(NR - 1) * 3 + k] = P[(M - 1) * 3 + k];
    up.set(Mw.elements[8], Mw.elements[9], Mw.elements[10]).normalize();
    for (let i = 0; i < NR; i++) {
      const a = Math.max(i - 1, 0) * 3, b = Math.min(i + 1, NR - 1) * 3;
      T_.set(C[b] - C[a], C[b + 1] - C[a + 1], C[b + 2] - C[a + 2]).normalize();
      if (i === 0) N_.crossVectors(T_, up);
      if (N_.lengthSq() < 1e-8) N_.set(1, 0, 0);
      N_.addScaledVector(T_, -N_.dot(T_)).normalize();          // carried along: no twisting
      B_.crossVectors(T_, N_);
      for (let r = 0; r <= RS; r++) {
        const ang = (r / RS) * Math.PI * 2, c = Math.cos(ang), s = Math.sin(ang), k = i * (RS + 1) + r;
        const nx = N_.x * c + B_.x * s, ny = N_.y * c + B_.y * s, nz = N_.z * c + B_.z * s;
        rpos[k * 3] = C[i * 3] + nx * rr; rpos[k * 3 + 1] = C[i * 3 + 1] + ny * rr; rpos[k * 3 + 2] = C[i * 3 + 2] + nz * rr;
        rnor[k * 3] = nx; rnor[k * 3 + 1] = ny; rnor[k * 3 + 2] = nz;
      }
    }
    ropeGeo.attributes.position.needsUpdate = true;
    ropeGeo.attributes.normal.needsUpdate = true;
  }

  function placeCard() {
    if (api.cardFree) {
      for (let i = 0; i < cpos.count; i++) cpos.setZ(i, cz[i] * api.cardFlat);
    } else {
      const y0 = CY + api.cardSlide;
      api.cardMesh?.position.set(0, y0, 0);
      for (let i = 0; i < cpos.count; i++) {
        const x = cpos.getX(i), ye = y0 + cpos.getY(i);
        // out of the mouth it leans towards you, so it throws a shadow back on the envelope
        cz[i] = bow(x, Math.min(ye, HINGE)) + 0.0045 * sstep(HINGE - 0.02, HINGE + 0.05, ye) + 0.22 * Math.max(ye - HINGE, 0) ** 1.6;
        cpos.setZ(i, cz[i]);
      }
    }
    cpos.needsUpdate = true;
  }

  function place() {
    for (let j = 0; j <= N; j++) {
      for (let i = 0; i <= FC; i++) {
        const k = j * (FC + 1) + i, x = across[k];
        const [y, z] = flapPoint(j, x);
        fpos[k * 3] = x; fpos[k * 3 + 1] = y; fpos[k * 3 + 2] = z;
      }
    }
    flapGeo.attributes.position.needsUpdate = true;
    flapGeo.computeVertexNormals();
    pinTo(topPivot, TOP_ROW, 0);
    pinTo(sealPivot, SEAL_ROW, SX);
    if (!cracked) pinTo(sealPivotB, SEAL_ROW, SX);           // once cracked, the lower half stays put
    sweepRope();
    placeCard();
  }
  function step(h) {
    Mp.copy(Mw);
    Mw.copy(env.matrixWorld); Mi.copy(Mw).invert();
    // gravity, as the envelope feels it, for the flap
    V.set(0, -1, 0).transformDirection(Mi);
    sim.gu = V.y; sim.gz = V.z;
    flapStep(h);
    pinTo(topPivot, TOP_ROW, 0);
    ropeStep(h);
    chipStep(h);
  }

  const api = {
    env, ropeMesh, sim, rope, step, place, cardGeo, cardMesh: null,
    cardFree: false, cardSlide: 0, cardFlat: 1,
    solid: [body, flapOut, sealMesh, sealBot],
    topZ: BTN_T[2] + DISC_Z,
    reset() { flapReset(); ropeReset(); ropeSettle(1.5); crackReset(); },
    crack,
    grab(i, at) { rope.g = i; rope.finger = at.slice(); rope.fx = at.slice(); },
    pull(at) { if (rope.g >= 0) rope.finger = at.slice(); },
    letGo() { rope.g = -1; rope.finger = null; },
    setScale(s) {
      // keep the cord where it was, relative to the envelope
      const old = S;
      S = s; env.scale.setScalar(s); env.updateMatrixWorld(true);
      if (old !== s) {
        const k = s / old, c = env.position;
        for (const A of [rope.P, rope.Q]) for (let i = 0; i < M; i++) for (let a = 0; a < 3; a++) A[i * 3 + a] = c.getComponent(a) + (A[i * 3 + a] - c.getComponent(a)) * k;
        Mw.copy(env.matrixWorld); Mi.copy(Mw).invert();
      }
      ropeRest();
    },
    dispose() { for (const x of disposables) x.dispose?.(); },
  };
  return api;
}

// ---------------------------------------------------------------------------
// Drawn textures

function sheet(w, h, base, rand, grain, fibres) {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const g = c.getContext("2d");
  g.fillStyle = base; g.fillRect(0, 0, w, h);
  const img = g.getImageData(0, 0, w, h), d = img.data;
  for (let i = 0; i < d.length; i += 4) { const n = (rand() - 0.5) * grain; d[i] += n; d[i + 1] += n; d[i + 2] += n * 0.9; }
  g.putImageData(img, 0, 0);
  g.lineCap = "round";
  const scale = w / 1024;
  for (let k = 0; k < fibres; k++) {
    const x = rand() * w, y = rand() * h, a = rand() * Math.PI, l = (6 + rand() * 22) * scale;
    g.strokeStyle = `rgba(${120 + rand() * 40},${112 + rand() * 30},${92 + rand() * 30},${0.03 + rand() * 0.05})`;
    g.lineWidth = (0.5 + rand() * 0.8) * scale;
    g.beginPath(); g.moveTo(x, y);
    g.quadraticCurveTo(x + Math.cos(a) * l * 0.5 + (rand() - 0.5) * 6 * scale, y + Math.sin(a) * l * 0.5 + (rand() - 0.5) * 6 * scale, x + Math.cos(a) * l, y + Math.sin(a) * l);
    g.stroke();
  }
  return c;
}

// handled paper: its edges a touch darker and soft-worn
function edgeWear(g, w, h, rand) {
  const e = w * 0.03;
  for (const [x, y, gw, gh, x0, y0, x1, y1] of [
    [0, 0, e, h, 0, 0, e, 0], [w - e, 0, e, h, w, 0, w - e, 0],
    [0, 0, w, e, 0, 0, 0, e], [0, h - e, w, e, 0, h, 0, h - e],
  ]) {
    const grad = g.createLinearGradient(x0, y0, x1, y1);
    grad.addColorStop(0, "rgba(70,62,46,0.16)"); grad.addColorStop(1, "rgba(70,62,46,0)");
    g.fillStyle = grad; g.fillRect(x, y, gw, gh);
  }
  for (let i = 0; i < 40; i++) {
    const t = rand(), side = Math.floor(rand() * 4);
    const x = side < 2 ? (side ? w - 2 : 2) : t * w, y = side < 2 ? t * h : (side === 2 ? 2 : h - 2);
    g.strokeStyle = `rgba(70,62,46,${0.06 + rand() * 0.1})`; g.lineWidth = 1 + rand() * 2;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + (rand() - 0.5) * 30, y + (rand() - 0.5) * 30); g.stroke();
  }
}

// pressed fibre board, oxblood, with a debossed ring
function boardTexture(rand) {
  const S = 256, c = document.createElement("canvas"); c.width = c.height = S;
  const g = c.getContext("2d");
  g.fillStyle = "#8a5a48"; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 1400; i++) { g.fillStyle = `rgba(${rand() < 0.5 ? "20,8,4" : "180,120,90"},${rand() * 0.14})`; g.fillRect(rand() * S, rand() * S, 1 + rand() * 2, 1 + rand() * 2); }
  g.strokeStyle = "rgba(20,8,4,0.45)"; g.lineWidth = 4; g.beginPath(); g.arc(S / 2, S / 2, S * 0.4, 0, Math.PI * 2); g.stroke();
  g.strokeStyle = "rgba(255,200,170,0.2)"; g.lineWidth = 2; g.beginPath(); g.arc(S / 2 - 1, S / 2 - 1, S * 0.4, 0, Math.PI * 2); g.stroke();
  return c;
}

function normalMap(S, rand) {
  const c = document.createElement("canvas"); c.width = c.height = S;
  const g = c.getContext("2d");
  g.fillStyle = "#808080"; g.fillRect(0, 0, S, S);
  for (let k = 0; k < 2600; k++) {
    const x = rand() * S, y = rand() * S, a = rand() * Math.PI, l = 4 + rand() * 18;
    g.strokeStyle = `rgba(${rand() < 0.5 ? "0,0,0" : "255,255,255"},${0.08 + rand() * 0.12})`;
    g.lineWidth = 0.6 + rand();
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
  }
  const h = g.getImageData(0, 0, S, S).data;
  const out = g.createImageData(S, S), o = out.data;
  const at = (x, y) => h[(((y + S) % S) * S + ((x + S) % S)) * 4] / 255;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const dx = (at(x + 1, y) - at(x - 1, y)) * 2, dy = (at(x, y + 1) - at(x, y - 1)) * 2;
    const l = Math.hypot(dx, dy, 1), i = (y * S + x) * 4;
    o[i] = (-dx / l * 0.5 + 0.5) * 255; o[i + 1] = (dy / l * 0.5 + 0.5) * 255; o[i + 2] = (1 / l * 0.5 + 0.5) * 255; o[i + 3] = 255;
  }
  g.putImageData(out, 0, 0);
  return new THREE.CanvasTexture(c);
}

function mulberry(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
