const canvas = document.querySelector("canvas");
const c = canvas.getContext("2d", { alpha: false });
const logo = document.querySelector("img");
const fps = 20;
const checkSeconds = 8;
const frameCount = (checkSeconds + 10) * fps;
const username = "sameaccount@example.com";
const kept = "example.com";
const sources = [
  { host: "login.example.com", field: "Member ID", passkeys: 2, totp: false },
  { host: "example.net", field: "Recovery code", passkeys: 1, totp: true },
];

// The scan groups logins before comparing passwords. URL verification is a separate review step.
const checks = [
  { start: 0.2, label: "Matching usernames", icon: "user", width: 216 },
  { start: 1.8, label: "Comparing domains", icon: "globe", width: 214 },
  { start: 3.4, label: "Potential duplicates\ndetected", icon: "copy", width: 222 },
  { start: 5.2, label: "Passwords match", icon: "check", width: 202 },
  { start: 6.75, label: "URLs verified", icon: "globe", width: 162 },
];

// Transfer times are relative to the end of the checks.
const stages = [
  { start: 1, title: "Joining verified URLs", icon: "globe" },
  { start: 2.5, title: "Copying custom fields", icon: "fields" },
  { start: 4.05, title: "Backing up passkeys", icon: "key" },
  { start: 5.6, title: "Backing up TOTP", icon: "shield" },
];
const fieldNames = sources.map((source) => source.field);
const duration = 1.3;
const moves = sources.flatMap(({ field, passkeys, totp }, source) => {
  const labels = {
    globe: "URL",
    fields: field,
    key: passkeys === 1 ? "1 passkey" : passkeys + " passkeys",
    shield: "TOTP",
  };
  return stages
    .filter(({ icon }) => icon !== "shield" || totp)
    .map(({ start, icon }) => ({
      source,
      icon,
      name: labels[icon],
      target: icon === "fields" ? field : icon,
      start: start + (icon === "shield" ? 0 : source * 0.18),
      amount: icon === "key" ? passkeys : 1,
    }));
});
const arrival = (m) => m.start + duration - 0.08;
const colors = {
  ink: "#eff7ff",
  muted: "#b7cce2",
  line: "#435c78",
  blue: "#a4d8ff",
  accent: "#ffd484",
  green: "#77edc6",
  box: "#0f2338",
  shine: "#99d5ff27",
};

const tau = Math.PI * 2;
const clamp = (x) => Math.max(0, Math.min(1, x));
const mix = (a, b, t) => a + (b - a) * t;
const ease = (t) => t * t * (3 - 2 * t);
const at = (t, a, b) => ease(clamp((t - a) / (b - a)));
const span = (t, a, b, d, e) => at(t, a, b) * (1 - at(t, d, e));
const bell = (t, a, b) => Math.sin(Math.PI * clamp((t - a) / (b - a)));
const col = (a, b, r) => {
  const lerp = (i) => Math.round(mix(parseInt(a.slice(i, i + 2), 16), parseInt(b.slice(i, i + 2), 16), r));
  return "rgb(" + lerp(1) + "," + lerp(3) + "," + lerp(5) + ")";
};
function grad(x, y, u, v, a, b) {
  const fill = c.createLinearGradient(x, y, u, v);
  fill.addColorStop(0, a);
  fill.addColorStop(1, b);
  return fill;
}
function light(x, y, r, color) {
  const fill = c.createRadialGradient(x, y, 0, x, y, r);
  fill.addColorStop(0, color);
  fill.addColorStop(1, color.slice(0, 7) + "00");
  c.fillStyle = fill;
  c.fillRect(x - r, y - r, r * 2, r * 2);
}
function group(x, y, s, opacity, fn) {
  if (s < 0.001 || opacity < 0.001) return;
  c.save();
  c.globalAlpha *= opacity;
  c.translate(x, y);
  c.scale(s, s);
  fn();
  c.restore();
}
function rect(x, y, w, h, r, fill, stroke, lw = 1) {
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  if (fill) {
    c.fillStyle = fill;
    c.fill();
  }
  if (stroke) {
    c.strokeStyle = stroke;
    c.lineWidth = lw;
    c.stroke();
  }
}
function dot(x, y, r, fill, stroke, lw = 1) {
  c.beginPath();
  c.arc(x, y, r, 0, tau);
  if (fill) {
    c.fillStyle = fill;
    c.fill();
  }
  if (stroke) {
    c.strokeStyle = stroke;
    c.lineWidth = lw;
    c.stroke();
  }
}
function line(d, color, width = 2) {
  c.lineWidth = width;
  c.strokeStyle = color;
  c.stroke(new Path2D(d));
}
function text(value, x, y, size, weight, color, align = "left", ls = -0.3) {
  c.font = weight + " " + size + "px Geist, system-ui, sans-serif";
  c.fillStyle = color;
  c.textAlign = align;
  c.textBaseline = "middle";
  c.letterSpacing = ls + "px";
  c.fillText(value, x, y);
}
function shadow(color, blur, y, fn) {
  c.save();
  c.shadowColor = color;
  c.shadowBlur = blur;
  c.shadowOffsetY = y;
  fn();
  c.restore();
}
const icons = {
  laptop: "M4 16V5Q4 3 6 3H18Q20 3 20 5V16M4 16H20L22 19Q23 21 21 21H3Q1 21 2 19Z",
  phone: "M8 2H16Q19 2 19 5V19Q19 22 16 22H8Q5 22 5 19V5Q5 2 8 2ZM11 18.5H13",
  user: "M16 7A4 4 0 1 1 8 7A4 4 0 1 1 16 7M4 21V19Q4 15 9 15H15Q20 15 20 19V21",
  fields: "M3 5h.8M8 5H21M3 12h.8M8 12H21M3 19h.8M8 19H21",
  archive: "M4 8V19Q4 21 6 21H18Q20 21 20 19V8M3 3H21Q22 3 22 4V7Q22 8 21 8H3Q2 8 2 7V4Q2 3 3 3ZM10 12H14",
  globe: "M22 12A10 10 0 1 1 2 12A10 10 0 1 1 22 12M2 12H22M12 2C6 7 6 17 12 22C18 17 18 7 12 2",
  key: "M20 4A6 6 0 0 0 10 10L2 18V22H6V19H9V16H11L14 13A6 6 0 0 0 20 4ZM16 7L17 8",
  shield: "M12 2C15 5 18 5 21 6V12C21 17 17 20 12 22C7 20 3 17 3 12V6C6 5 9 5 12 2ZM8.5 12L11 14.5L16 9.5",
  check: "M5 12L10 17L20 7",
  copy: "M9 5V4Q9 2 11 2H20Q22 2 22 4V13Q22 15 20 15H19M4 9H13Q15 9 15 11V20Q15 22 13 22H4Q2 22 2 20V11Q2 9 4 9Z",
  star: "M12 2V22M3.34 7L20.66 17M3.34 17L20.66 7",
};
const icon = (name, x, y, size, color, w = 1.9) =>
  group(x, y, size / 24, 1, () => {
    c.translate(-12, -12);
    line(icons[name], color, w);
  });
function chip(x, y, width, counts = {}) {
  group(x, y, width / 36, 1, () => {
    const ink = "#112947";
    rect(-18, -18, 36, 36, 10.5, grad(-18, -18, -9, 18, "#b9e9ff", "#73b8ff"));
    // Complete the logo's dot and dash as the two custom fields arrive.
    icon("star", 0, counts[fieldNames[0]] ? -4.2 : 0, 16.56, ink, 5);
    if (counts[fieldNames[0]]) dot(-7.5, 9.6, 2.7, ink);
    if (counts[fieldNames[1]]) rect(-1.8, 7, 12, 5.2, 2.6, ink);
  });
}
function sparkle(x, y, r, ink) {
  group(x, y, r, 1, () => {
    const p = new Path2D("M0 -1 Q.1 -.1 1 0 Q.1 .1 0 1 Q-.1 .1 -1 0 Q-.1 -.1 0 -1");
    c.fillStyle = ink;
    c.fill(p);
  });
}
function statusBadge(show, label, mark, width, matched = false) {
  const ink = matched ? colors.green : colors.blue;
  const fill = matched ? "#173838" : "#17314a";
  group(461, 200 + 6 * (1 - show), 0.94 + 0.06 * show, show, () => {
    const lines = label.split("\n");
    const height = 36 + (lines.length - 1) * 20;
    rect(-width / 2, -height / 2, width, height, 18, fill, ink + "4d", 1.2);
    icon(mark, -width / 2 + 21, 0, 19, ink, 2.4);
    lines.forEach((line, i) => text(line, 12, 19 - height / 2 + 20 * i, 17, 590, ink, "center"));
  });
}
function website(host, x, y, size, comparing = 0, verified = 0) {
  const [prefix, suffix] = host.split("example");
  const left = x;
  for (const part of [prefix, "example", suffix]) {
    if (!part) continue;
    const shared = part === "example";
    const ink = shared ? col(colors.blue, colors.green, comparing) : colors.ink;
    text(part, x, y, size, shared ? 700 : 560, ink);
    const width = c.measureText(part).width;
    if (shared && comparing) rect(x, y + size * 0.62, width * comparing, 2.3, 1, ink);
    x += width;
  }
  if (verified) rect(left, y + size * 0.62, (x - left) * verified, 2.3, 1, colors.blue);
}
function credentials(x, y, ink, matching, passwordTime) {
  text(username, x, y, 16, 510, col(ink, colors.green, matching), "left", -0.4);
  for (let j = 0; j < 8; j++) {
    const delay = j * 0.055;
    const glow = span(passwordTime, delay, delay + 0.23, 1.3, 1.55);
    const peak = bell(passwordTime, delay, delay + 0.42);
    icon("star", x + 6 + j * 16, y + 25 - 2 * peak, 12 + 3 * peak, col(ink, colors.green, glow), 3.2);
  }
  group(x + 146, y + 25, 1, span(passwordTime, 0.46, 0.71, 1.3, 1.55), () => {
    dot(0, 0, 9, colors.green);
    icon("check", 0, 0, 14, "#102f45", 3.3);
  });
}
function heading(t) {
  c.drawImage(logo, 29, 12, 48, 48);
  text("Vault Deduplicate", 86, 37, 27, 680, colors.ink, "left", -0.8);
  function caption(first, last, opacity) {
    group(906, 37, 1, opacity, () => {
      text(last, 0, 0, 23, 660, colors.ink, "right", -0.5);
      text(first, -c.measureText(last).width - 6, 0, 23, 490, colors.muted, "right", -0.5);
    });
  }
  caption("Different URLs.", "Same account.", 1 - at(t, 0.38, 0.8) + at(t, 9.56, 10));
  for (const [i, { title, start }] of stages.entries()) {
    const end = stages[i + 1]?.start ?? 7.05;
    const show = span(t, start - 0.1, start + 0.12, end - 0.29, end - 0.1);
    group(906, 37 + 5 * (1 - show), 1, show, () => text(title, 0, 0, 23, 610, colors.ink, "right", -0.5));
  }
  caption("Three URLs.", "One saved login.", span(t, 6.94, 7.33, 9.07, 9.43));
}
function contents(i, t, ink, accent) {
  for (const m of moves) {
    if (m.source !== i || m.icon === "globe") continue;
    const x = m.icon === "shield" ? 137 : 0,
      y = m.icon === "fields" ? 0 : 31;
    const active = span(t, m.start - 0.22, m.start + 0.1, arrival(m) - 0.15, arrival(m) + 0.12);
    const hue = col(ink, accent, active);
    icon(m.icon, x, y, 19 + 3 * active, hue, 2.2);
    text(m.name, x + 17, y + 1, 17, 530, hue);
  }
}
function received(t) {
  const counts = { globe: 1, [fieldNames[0]]: 0, [fieldNames[1]]: 0, key: 0, shield: 0 };
  for (const m of moves) {
    if (t >= arrival(m)) counts[m.target] += m.amount;
  }
  return counts;
}
function destination(t) {
  const p = colors;
  const { globe: urls, ...counts } = received(t);
  const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
  chip(-118, -100, 37, counts);
  website(kept, -89, -106, 22);
  text(username, -89, -81, 15.5, 490, p.muted);
  group(99, -106, 1, 1, () => {
    rect(-37, -14, 74, 28, 14, p.box);
    text(urls + (urls === 1 ? " URL" : " URLs"), 0, 1, 16, 620, p.blue, "center");
  });
  line("M-135 -61H135", p.line, 1.3);
  text("Custom fields", -135, -36, 19, 620, p.ink);
  const glow = Math.max(
    ...moves.filter((m) => m.icon !== "globe").map((m) => bell(t, arrival(m) - 0.08, arrival(m) + 0.33)),
  );
  group(118, -36, 1 + 0.16 * glow, 1, () => {
    rect(-18, -14, 36, 28, 9, p.box);
    text(String(total), 0, 1, 19, 690, p.blue, "center");
  });
  const rows = [...fieldNames, "key", "shield"];
  for (const [i, target] of rows.entries()) {
    const name = target === "key" ? "Passkey backups" : target === "shield" ? "TOTP backup" : target;
    const y = -3 + i * 28;
    const count = counts[target];
    const pulse = Math.max(
      ...moves.filter((m) => m.target === target).map((m) => bell(t, arrival(m) - 0.14, arrival(m) + 0.45)),
      0,
    );
    const hue = i < 2 ? p.blue : p.accent;
    group(0, y, 1, pulse, () => rect(-143, -13, 286, 27, 8, p.shine));
    icon(i < 2 ? "fields" : target, -125, y, 18, count ? hue : p.muted, 2.2);
    text(name, -105, y + 1, 17, 510, count ? p.ink : p.muted);
    if (i < 2 && count) icon("check", 118, y, 19, p.green, 3.3);
    else text(count ? String(count) : "–", 118, y + 1, 18, 650, count ? hue : p.muted, "center");
  }
  line("M-135 101H135", p.line, 1.2);
  icon("key", -125, 121, 17, p.muted);
  icon("shield", -102, 121, 17, p.muted);
  text("Active keys unchanged", -84, 122, 16, 510, p.muted);
}
function packets(t, paths) {
  for (const m of moves) {
    const f = (t - m.start) / duration;
    if (f <= 0 || f >= 1) continue;
    const phase = 2 * f - 1;
    const u = 0.5 + 0.5 * mix(phase, phase ** 3, 0.65),
      path = paths[m.source];
    const [x, y] = path(u),
      show = span(f, 0, 0.28, 0.72, 1);
    const ink = m.source ? "#c3b5ff" : "#95d1ff";
    const fill = m.source ? "#2b2850" : "#143451";
    const from = Math.max(0, u - 0.34),
      [ax, ay] = path(from);
    c.beginPath();
    for (let k = 0; k <= 20; k++) c.lineTo(...path(mix(from, u, k / 20)));
    c.lineWidth = 3;
    c.strokeStyle = grad(ax, ay, x, y, ink + "00", ink);
    c.stroke();
    group(x, y, 0.13 + 0.87 * show, Math.min(1, show * 2), () => {
      c.font = "600 17px Geist,system-ui,sans-serif";
      const half = c.measureText(m.name).width / 2 + 31;
      shadow("#051729aa", 12, 4, () => rect(-half, -19, half * 2, 38, 19, fill));
      rect(-half, -19, half * 2, 38, 19, null, ink, 1.7);
      icon(m.icon, -half + 21, 0, 21, ink, 2.2);
      text(m.name, 13, 1, 17, 600, ink, "center");
    });
  }
}
function drawFrame(frame) {
  const elapsed = frame / fps;
  const t = elapsed - checkSeconds;
  const reset = at(t, 9.25, 10);
  const cues = checks.map(({ start }, i) => {
    const end = checks[i + 1]?.start ?? checkSeconds + 0.19;
    return span(elapsed, start, start + 0.25, end - 0.25, end);
  });
  const [usernames, domains, , passwords] = checks;
  const [, , detected, , verified] = cues;
  const passwordTime = elapsed - passwords.start;
  const usernameGlow = span(
    elapsed,
    usernames.start,
    usernames.start + 0.5,
    passwords.start - 0.25,
    passwords.start,
  );
  const domainGlow = span(
    elapsed,
    domains.start,
    domains.start + 0.5,
    passwords.start - 0.25,
    passwords.start,
  );
  const details = at(t, 0.31, 0.96) * (1 - reset),
    archived = at(t, 7.04, 7.59) * (1 - reset);
  c.lineCap = "round";
  c.lineJoin = "round";
  c.fillStyle = "#0c1522";
  c.fillRect(0, 0, canvas.width, canvas.height);
  light(803, 149, 430, "#27537a40");
  light(121, 397, 320, "#515c9820");
  for (let y = 8; y < 400; y += 24) for (let x = 0; x <= 960; x += 24) dot(x, y, 1, "#96b5da2b");
  heading(t);
  c.save();
  c.translate(0, 16);
  const paths = [];
  const { blue: cool, green, ink: white } = colors;
  for (const [i, { host }] of sources.entries()) {
    const side = i ? 1 : -1,
      y = i ? 281 : 119,
      hue = i ? "#bbb4ff" : cool;
    const path = (u) => [335 + 253 * u, 200 + side * (81 - 44 * ease(u))];
    paths.push(path);
    c.beginPath();
    for (let k = 0; k <= 50; k++) c.lineTo(...path(k / 50));
    c.lineWidth = 2.2;
    c.strokeStyle = detected ? col("#34495f", green, 0.78 * detected) : col("#34495f", hue, 0.38 * details);
    c.stroke();
    group(194, y, 1, 1, () => {
      const h = 57 + 5 * details;
      shadow("#01071152", 15, 7, () =>
        rect(-162, -h, 303, 2 * h, 19, grad(0, -57, 0, 57, "#202f43", "#192739")),
      );
      rect(-162, -h, 303, 2 * h, 19, null, col("#384f68", green, 0.8 * detected), 1.5);
      rect(-147, -22, 44, 44, 13, i ? "#383858" : "#214364");
      icon(i ? "phone" : "laptop", -125, 0, 27, hue, 1.8);
      website(host, -89, -27 - 6 * details + 18 * archived, 21, domainGlow, verified);
      group(-89, 1, 1, 1 - at(details, 0, 0.48), () =>
        credentials(0, 0, "#bbcee4", usernameGlow, passwordTime),
      );
      group(-80, 7 * (1 - details), 1, at(details, 0.41, 1) * (1 - at(archived, 0, 0.55)), () =>
        contents(i, t, "#c4d6ea", "#ffe09b"),
      );
      group(-80, 16 + 8 * (1 - archived), 1, at(archived, 0.44, 1), () => {
        icon("archive", 0, 0, 18, "#adc3db");
        text("Archived", 17, 1, 17, 480, "#bfd0e4");
      });
      dot(141, 0, 5, hue, "#142438", 2);
    });
  }
  group(747, 200, 1 + 0.014 * bell(t, 7.03, 7.53), 1, () => {
    const h = 109 + 33 * details;
    shadow("#348ae52e", 32, 0, () =>
      rect(-159, -h, 318, 2 * h, 23, grad(0, -126, 0, 126, "#253d56", "#192b40")),
    );
    rect(
      -159,
      -h,
      318,
      2 * h,
      23,
      null,
      detected ? col("#638db6", green, 0.8 * detected) : col("#638db6", "#90ceff", details),
      2,
    );
    group(0, 0, 1, 1 - at(details, 0, 0.48), () => {
      chip(-115, -40, 48);
      website(kept, -78, -66, 23, domainGlow, verified);
      credentials(-78, -37, "#c1d9f3", usernameGlow, passwordTime);
      line("M-133 21H133", "#405872", 1.5);
      icon("globe", -111, 63, 23, cool);
      text("1 website", -88, 64, 18, 500, "#d9e8fa");
      icon("key", 73, 63, 23, "#ffd484");
      icon("shield", 108, 63, 23, "#ffd484");
    });
    group(0, 0, 1, at(details, 0.45, 1), () => destination(t));
    for (const y of [-37, 37]) dot(-159, y, 5, cool, "#192b40", 2);
    group(152, -134, 0.3 + 0.7 * archived + 0.12 * bell(t, 7.14, 7.77), archived, () => {
      dot(0, 0, 21, green, "#102338", 4);
      icon("check", 0, 0, 28, "#0e3540", 3.1);
    });
  });
  for (const [i, { label, icon, width }] of checks.entries()) {
    statusBadge(cues[i], label, icon, width, icon === "copy" || icon === "check");
  }
  statusBadge(span(t, 0.22, 0.51, 1.38, 1.65), "Join approved", "check", 174);
  packets(t, paths);
  const glint = bell(t, 7.05, 7.88);
  sparkle(928, 42, 8 * glint, white);
  sparkle(865, 45, 6 * glint, cool);
  c.restore();
}

const ready = Promise.all([logo.decode(), document.fonts.load("600 17px Geist")]);
if (location.search !== "?render") {
  ready.then(() => {
    const button = document.querySelector("button");
    let frame = 0,
      start,
      request;
    function tick(now) {
      const current = Math.floor((Math.max(0, now - start) * fps) / 1000) % frameCount;
      if (current !== frame) {
        frame = current;
        drawFrame(frame);
      }
      request = requestAnimationFrame(tick);
    }
    function toggle() {
      if (request) {
        cancelAnimationFrame(request);
        request = undefined;
      } else {
        start = performance.now() - (frame * 1000) / fps;
        request = requestAnimationFrame(tick);
      }
      button.textContent = request ? "Pause" : "Play";
    }
    button.onclick = toggle;
    drawFrame(frame);
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) toggle();
  });
}
