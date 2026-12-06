// 雲點球：球面神經網路（近鄰連線＋訊號脈衝放電）＋注視游標＋有機形變；移植自 orb/AiCloudSkin.cs
// 四種狀態是不同「行為」，另有隨機小事件與參數低頻漂移，避免看久了像固定循環
const N = 270, K = 3, ALTK = 6, MAXP = 64, B = 16, EB = 12
const R = 36, ORBIT = 51, C = 60
const OTILT = 18 * Math.PI / 180, OROLL = -15 * Math.PI / 180, TAU = Math.PI * 2
const EV_LONG = 0, EV_CLUSTER = 1, EV_REWIRE = 2, EV_CONDENSE = 3, EV_SWEEP = 4, EV_SPIN = 5, EV_COUNT = 6
const COLORS = { working: [0xB8, 0x9C, 0xFF], done: [0x7C, 0xF0, 0xA8], attention: [0xFF, 0x7A, 0x86], idle: [0x7F, 0xD8, 0xFF] }
const WHITE = [255, 255, 255], SPARK = [0xDF, 0xF4, 0xFF], RED = [0xFF, 0x9A, 0xA4]

const colorOf = s => COLORS[s] || COLORS.idle
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t))
const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a.toFixed(3)})`
const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v
const frac = v => v - Math.floor(v)
const ease = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t) }
const bk = a => clamp((a * B | 0) - 1, 0, B - 1)
const ebk = a => clamp((a * EB | 0) - 1, 0, EB - 1)
const rint = (lo, hi) => lo + (Math.random() * (hi - lo + 1) | 0)

// 光暈貼圖：放電／脈衝 working 時上百個，逐個建放射漸層太貴，烘一張用 globalAlpha 貼
function bake(c) {
  const cv = document.createElement('canvas'); cv.width = cv.height = 48
  const g = cv.getContext('2d'), gr = g.createRadialGradient(24, 24, 0, 24, 24, 24)
  gr.addColorStop(0, rgba(c, 220 / 255)); gr.addColorStop(0.4, rgba(c, 80 / 255)); gr.addColorStop(1, rgba(c, 0))
  g.fillStyle = gr; g.fillRect(0, 0, 48, 48)
  return cv
}

export default {
  key: 'aicloud',
  name: '雲點球',
  create() {
    // 基底方向（Fibonacci＋微擾）與「規則結構」目標方向（緯度環）
    const bx = new Float64Array(N), by = new Float64Array(N), bz = new Float64Array(N)
    const lx = new Float64Array(N), ly = new Float64Array(N), lz = new Float64Array(N), seed = new Float64Array(N)
    const vx = new Float64Array(N), vy = new Float64Array(N), vz = new Float64Array(N), sx = new Float64Array(N), sy = new Float64Array(N)
    const fire = new Float64Array(N), fireKind = new Uint8Array(N)

    const golden = Math.PI * (3 - Math.sqrt(5))
    for (let i = 0; i < N; i++) {
      let y = 1 - 2 * (i + 0.5) / N
      const r = Math.sqrt(1 - y * y), a = golden * i
      // 微擾打破 Fibonacci 的規則紋路，看起來才像有機的神經叢
      const x = Math.cos(a) * r + (Math.random() - 0.5) * 0.09, z = Math.sin(a) * r + (Math.random() - 0.5) * 0.09
      y += (Math.random() - 0.5) * 0.06
      const l = Math.hypot(x, y, z)
      bx[i] = x / l; by[i] = y / l; bz[i] = z / l
      seed[i] = Math.random() * TAU
    }
    {
      // 緯度環：環內依原經度排序再分配槽位，讓每點移動距離最小
      const RINGS = 12, w = []
      let sum = 0
      for (let j = 0; j < RINGS; j++) { w[j] = Math.sin(Math.PI * (j + 0.5) / RINGS); sum += w[j] }
      const order = [...Array(N).keys()].sort((a, b) => by[b] - by[a])
      let pos = 0
      for (let j = 0; j < RINGS; j++) {
        const c = j === RINGS - 1 ? N - pos : Math.round(N * w[j] / sum), lat = Math.PI * (j + 0.5) / RINGS
        const mem = order.slice(pos, pos + c).sort((a, b) => Math.atan2(bz[a], bx[a]) - Math.atan2(bz[b], bx[b]))
        mem.forEach((m, k) => {
          const lon = -Math.PI + TAU * (k + 0.5) / c
          lx[m] = Math.cos(lon) * Math.sin(lat); ly[m] = Math.cos(lat); lz[m] = Math.sin(lon) * Math.sin(lat)
        })
        pos += c
      }
    }

    // 鄰接表：建構時算好，執行期不找鄰居；alt 為重新連線事件用的較遠連線
    const near = new Set(), alt = new Set()
    for (let i = 0; i < N; i++) {
      const cand = []
      for (let j = 0; j < N; j++) if (j !== i) cand.push([bx[i] * bx[j] + by[i] * by[j] + bz[i] * bz[j], j])
      cand.sort((a, b) => b[0] - a[0])
      for (let k = 0; k < ALTK; k++) {
        const j = cand[k][1], key = Math.min(i, j) * N + Math.max(i, j)
        if (k < K) near.add(key); else alt.add(key)
      }
    }
    const ea = [], eb = [], xa = [], xb = []
    const nearKeys = [...near].sort((a, b) => a - b)
    for (const k of nearKeys) { ea.push(k / N | 0); eb.push(k % N) }
    let xi = 0
    for (const k of [...alt].sort((a, b) => a - b)) if (!near.has(k) && xi++ % 2 === 0) { xa.push(k / N | 0); xb.push(k % N) }  // 取一半，重新連線時不至於糊成一片
    const NE = ea.length, heat = new Float64Array(NE)
    const adj = Array.from({ length: N }, () => [])
    for (let e = 0; e < NE; e++) { adj[ea[e]].push([eb[e], e]); adj[eb[e]].push([ea[e], e]) }

    const pFrom = new Int32Array(MAXP), pTo = new Int32Array(MAXP), pEdge = new Int32Array(MAXP), pEnergy = new Int32Array(MAXP)
    const pKind = new Uint8Array(MAXP), pProg = new Float64Array(MAXP), pSpeed = new Float64Array(MAXP), pBranch = new Float64Array(MAXP)
    const pAlive = new Uint8Array(MAXP)

    // 事件槽：同時最多 2 個，控制成本
    const evType = [-1, -1], evStart = [0, 0], evDur = [1, 1], evX = [0, 0], evY = [0, 0], evZ = [1, 1], evAux = [0, 0]
    let nextEvent = 3

    let status = 'idle', agents = 0, time = 0, flow = 0, yaw = 0, orbitAngle = 0, spawnAcc = 0
    let doneStart = -100, beatStart = 0, prevBeatT = 10
    let wk = 0, at = 0                       // working／attention 的平滑權重，讓行為漸變不跳格
    let gx = 0, gy = 0, gz = 1, wS = 0, pullX = 0, pullY = 0   // 注視方向（視圖空間）與游標注意強度
    const satQ = new Float64Array(8)

    let colFrom = colorOf('idle'), colTo = colFrom, colNow = colFrom, colT = 1
    let dotF = [], brightF = [], edgeS = [], hotS = [], bright
    const redF = []
    for (let b = 0; b < B; b++) redF[b] = rgba(RED, (b + 1) / B)
    const sparkImg = bake(SPARK), redImg = bake(RED)
    let brightImg

    function rebuild() {
      const dot = mix(colNow, WHITE, 0.3)
      bright = mix(colNow, WHITE, 0.7)
      for (let b = 0; b < B; b++) { const a = (b + 1) / B; dotF[b] = rgba(dot, a); brightF[b] = rgba(bright, a) }
      // 顯示卡畫細線較淡，線寬與 alpha 略高於 C# 版
      for (let b = 0; b < EB; b++) { const a = (b + 1) / EB; edgeS[b] = rgba(colNow, a * 0.55); hotS[b] = rgba(bright, a * 0.95) }
      brightImg = bake(bright)
    }
    rebuild()

    // ---------- 脈衝 ----------
    function randNeighbor(node, exclude) {
      const l = adj[node]
      if (!l.length) return null
      for (let t = 0; t < 4; t++) { const j = l[Math.random() * l.length | 0]; if (j[0] !== exclude) return j }
      return l[Math.random() * l.length | 0]
    }
    function spawn(from, to, edge, energy, kind, speed, branch) {
      for (let p = 0; p < MAXP; p++) {
        if (pAlive[p]) continue
        pAlive[p] = 1; pFrom[p] = from; pTo[p] = to; pEdge[p] = edge; pEnergy[p] = energy
        pKind[p] = kind; pSpeed[p] = speed; pBranch[p] = branch; pProg[p] = 0
        return
      }
    }
    function spawnFrom(node, energy, kind, speed, branch) {
      const j = randNeighbor(node, -1)
      if (j) spawn(node, j[0], j[1], energy, kind, speed, branch)
    }
    function stepPulses(dt) {
      for (let p = 0; p < MAXP; p++) {
        if (!pAlive[p]) continue
        pProg[p] += pSpeed[p] * dt
        if (heat[pEdge[p]] < 0.9) heat[pEdge[p]] = 0.9
        if (pProg[p] < 1) continue
        pAlive[p] = 0
        const to = pTo[p]
        fire[to] = 1; fireKind[to] = pKind[p]
        if (pEnergy[p] <= 0) continue
        const kids = Math.random() < pBranch[p] ? 2 : 1
        for (let c = 0; c < kids; c++) {
          const j = randNeighbor(to, pFrom[p])
          if (j) spawn(to, j[0], j[1], pEnergy[p] - 1, pKind[p], pSpeed[p], pBranch[p] * 0.85)
        }
      }
    }
    // 抽幾個候選取最靠近注視方向者，讓放電集中在「看著的地方」
    function pickNode(bias) {
      let best = Math.random() * N | 0, bs = vx[best] * gx + vy[best] * gy + vz[best] * gz
      const tries = 1 + bias * 6 | 0
      for (let t = 0; t < tries; t++) {
        const i = Math.random() * N | 0, s = vx[i] * gx + vy[i] * gy + vz[i] * gz
        if (s > bs) { bs = s; best = i }
      }
      return best
    }

    // ---------- 行為 ----------
    function updateGaze(dt, c) {
      let tw = 0, cdx = 0, cdy = 0, cdz = 1, sdx = 0, sdy = 0
      if (c) {
        const dx = c.x - C, dy = c.y - C, dist = Math.hypot(dx, dy)
        tw = clamp((300 - dist) / 220, 0, 1)
        const l = Math.hypot(dx, dy, 70)
        cdx = dx / l; cdy = -dy / l; cdz = 70 / l
        if (dist > 1) { sdx = dx / dist; sdy = dy / dist }
      }
      // 沒在看游標時自己慢慢「東張西望」
      const ax = 0.45 * Math.sin(time * 0.11) + 0.2 * Math.sin(time * 0.037), ay = 0.3 * Math.sin(time * 0.083 + 1)
      const al = Math.hypot(ax, ay, 1)
      const k = c ? Math.max(tw, at) : 0   // attention 不論遠近都朝游標伸手
      const tx = ax / al * (1 - k) + cdx * k, ty = ay / al * (1 - k) + cdy * k, tz = 1 / al * (1 - k) + cdz * k
      const tl = Math.hypot(tx, ty, tz)
      const f = Math.min(1, dt * 1.8)      // 慢慢轉過來，才像「看」而不是黏著
      gx += (tx / tl - gx) * f; gy += (ty / tl - gy) * f; gz += (tz / tl - gz) * f
      const gl = Math.hypot(gx, gy, gz); gx /= gl; gy /= gl; gz /= gl
      wS += (tw - wS) * Math.min(1, dt * 2)
      pullX += (sdx * 4 * tw - pullX) * f; pullY += (sdy * 4 * tw - pullY) * f
    }

    function spontaneous(dt, td) {
      let rate, branch, speed, eMin, eMax
      if (status === 'working') { rate = 7 + 3 * Math.sin(time * 0.7); branch = 0.42; speed = 6.5; eMin = 4; eMax = 9 }
      else if (status === 'done' && td < 0.7) { rate = 40; branch = 0; speed = 9; eMin = 1; eMax = 2 }
      else if (status === 'attention') { rate = 0.6; branch = 0.1; speed = 4; eMin = 1; eMax = 3 }
      else { rate = 0.35 + 0.25 * Math.sin(time / 17) + 1.4 * wS; branch = 0.12; speed = 3.2; eMin = 1; eMax = 4 }
      spawnAcc += dt * rate
      while (spawnAcc >= 1) {
        spawnAcc -= 1
        // 略偏正面，否則脈衝都擠在球緣（投影壓縮）
        spawnFrom(pickNode(status === 'working' ? 0.25 : 0.5), rint(eMin, eMax), 0, speed * (0.8 + 0.4 * Math.random()), branch)
      }
    }

    // 心跳：lub-dub 兩拍，每拍從注視方向放出紅色脈衝
    function heartbeat() {
      if (status !== 'attention') return
      const tb = (time - beatStart) % 1.05
      const beat = tb < prevBeatT || (prevBeatT < 0.24 && tb >= 0.24)
      prevBeatT = tb
      if (!beat) return
      for (let k = 0; k < 3; k++) { const n = pickNode(0.9); fire[n] = 1; fireKind[n] = 1; spawnFrom(n, 3, 1, 5, 0.3) }
    }
    function beatEnv() {
      const tb = (time - beatStart) % 1.05
      return Math.exp(-tb * 9) + (tb >= 0.24 ? 0.7 * Math.exp(-(tb - 0.24) * 9) : 0)
    }

    // 子意識回報抵達主球：在接點附近點亮一顆神經元並往內傳
    function satellites() {
      for (let k = 0; k < agents; k++) {
        const q = frac(time * (0.45 + 0.07 * k) + k * 0.61)
        if (q < satQ[k]) {
          const a = orbitAngle + k * TAU / agents, x = Math.cos(a), y = Math.sin(a) * Math.sin(OTILT)
          const dx = x * Math.cos(OROLL) - y * Math.sin(OROLL), dy = x * Math.sin(OROLL) + y * Math.cos(OROLL)
          let bi = 0, bs = -1e9
          for (let i = 0; i < N; i++) {
            if (vz[i] < 0) continue
            const s = (sx[i] - C) * dx + (sy[i] - C) * dy
            if (s > bs) { bs = s; bi = i }
          }
          fire[bi] = 1; fireKind[bi] = 0
          spawnFrom(bi, 3, 0, 5, 0.3)
        }
        satQ[k] = q
      }
    }

    // ---------- 隨機小事件 ----------
    function events() {
      for (let s = 0; s < 2; s++) {
        if (evType[s] < 0) continue
        const p = (time - evStart[s]) / evDur[s]
        if (p >= 1) { evType[s] = -1; continue }
        if (evType[s] === EV_CLUSTER) {
          // 區域神經元同步閃爍三次
          const beat = p * 3.5 | 0
          if (beat !== evAux[s] && beat < 3) {
            evAux[s] = beat
            for (let i = 0; i < N; i++) if (vx[i] * evX[s] + vy[i] * evY[s] + vz[i] * evZ[s] > 0.88) { fire[i] = 0.9; fireKind[i] = 0 }
          }
        } else if (evType[s] === EV_SWEEP) {
          // 平面波前沿方向掃過球，經過的節點放電
          const front = 1.2 - 2.4 * ease(p), prev = evAux[s]
          for (let i = 0; i < N; i++) {
            const d = vx[i] * evX[s] + vy[i] * evY[s] + vz[i] * evZ[s]
            if (d <= prev && d > front) { fire[i] = Math.max(fire[i], 0.75); fireKind[i] = 0 }
          }
          evAux[s] = front
        }
      }
      if (time < nextEvent || (status === 'done' && time - doneStart < 4) || status === 'attention') return
      const working = status === 'working'
      nextEvent = time + (working ? 1 + 2 * Math.random() : 4 + 6 * Math.random())
      const slot = evType[0] < 0 ? 0 : evType[1] < 0 ? 1 : -1
      if (slot < 0) return
      const other = evType[1 - slot], heavy = t => t === EV_CONDENSE || t === EV_REWIRE
      let t
      do t = Math.random() * EV_COUNT | 0; while (t === other || (heavy(t) && heavy(other)))
      // 有游標時一半機率從游標方向來，像對你有反應
      let dx = Math.random() * 2 - 1, dy = Math.random() * 2 - 1, dz = Math.random() * 0.8 + 0.2
      if (wS > 0.3 && Math.random() < 0.5) { dx = gx; dy = gy; dz = gz }
      const dl = Math.hypot(dx, dy, dz)
      evType[slot] = t; evStart[slot] = time; evX[slot] = dx / dl; evY[slot] = dy / dl; evZ[slot] = dz / dl; evAux[slot] = 1.3
      evDur[slot] = t === EV_CONDENSE ? 4.5 : t === EV_REWIRE ? 4 : t === EV_SPIN ? 3 : t === EV_SWEEP ? 1.6 : t === EV_CLUSTER ? 1.4 : 1
      if (t === EV_CLUSTER) evAux[slot] = -1
      if (t === EV_SPIN) evAux[slot] = Math.random() < 0.5 ? -1 : 1
      if (t === EV_LONG) {
        // 一條長思考路徑：不分岔、跨過半顆球
        const n = pickNode(0.3)
        fire[n] = 1; fireKind[n] = 0
        spawnFrom(n, working ? 16 : 12, 0, 5.5, 0)
      }
    }
    // 事件包絡：smoothstep 淡入淡出
    function eventEnv(type) {
      let v = 0
      for (let s = 0; s < 2; s++) {
        if (evType[s] !== type) continue
        const p = (time - evStart[s]) / evDur[s]
        v = Math.max(v, p < 0.3 ? ease(p / 0.3) : p > 0.65 ? ease((1 - p) / 0.35) : 1)
      }
      return v
    }
    const eventSign = type => evType[0] === type ? evAux[0] : evType[1] === type ? evAux[1] : 1

    function advance(dt, cursor) {
      const td = time - doneStart
      wk += ((status === 'working' ? 1 : 0) - wk) * Math.min(1, dt * 1.6)
      at += ((status === 'attention' ? 1 : 0) - at) * Math.min(1, dt * 2.5)
      updateGaze(dt, cursor)
      // 低頻漂移：多個不可公約週期的 sin 疊加，任兩刻姿態都不同
      const drift = 0.5 * Math.sin(time / 37) + 0.3 * Math.sin(time / 23 + 1.3) + 0.2 * Math.sin(time / 61 + 4)
      flow += dt * (0.3 + 0.08 * drift + 1.3 * wk + 0.4 * at)
      let spin = (TAU / 48 * (1 + 0.5 * drift) + TAU / 9 * wk) * (1 - 0.65 * wS)
      spin += TAU * 0.9 * eventEnv(EV_SPIN) * eventSign(EV_SPIN)
      yaw += dt * spin
      orbitAngle += dt * TAU / (7 + 2 * drift)

      const target = colorOf(status === 'done' && td > 2.6 ? 'idle' : status)
      if (target !== colTo) { colFrom = colNow; colTo = target; colT = 0 }
      if (colT < 1) {
        colT = Math.min(1, colT + dt / 0.6)
        colNow = mix(colFrom, colTo, ease(colT))
        rebuild()
      }

      stepPulses(dt)
      const fd = Math.exp(-dt * 3.2), hd = Math.exp(-dt * (1.6 + 0.8 * wk))
      for (let i = 0; i < N; i++) fire[i] *= fd
      for (let e = 0; e < NE; e++) heat[e] *= hd
      spontaneous(dt, td)
      heartbeat()
      satellites()
      events()
    }

    // ---------- 繪製 ----------
    const lineBuckets = Array.from({ length: EB * 2 }, () => [])
    function addSeg(b, x0, y0, x1, y1) { lineBuckets[b].push(x0, y0, x1, y1) }

    function ring(ctx, x, y, p, strength) {
      if (p < 0 || p >= 1) return
      ctx.globalAlpha = Math.min(1, (1 - p) * strength)
      // 擴散上限比 C# 版略小：核心會隨注視偏移，原幅度會被 120 畫布裁掉
      ctx.beginPath(); ctx.arc(x, y, R * (0.25 + 1.15 * ease(p)), 0, TAU); ctx.stroke()
    }

    function drawSatellites(ctx, front) {
      const n = agents, so = Math.sin(OTILT), co = Math.cos(OTILT), cR = Math.cos(OROLL), sR = Math.sin(OROLL)
      for (let k = 0; k < n; k++) {
        const a = orbitAngle + k * TAU / n, x = Math.cos(a), z0 = Math.sin(a), y = z0 * so, z = z0 * co
        if ((z >= 0) !== front) continue
        const t = (z + 1) / 2, ox = x * cR - y * sR, oy = x * sR + y * cR
        const X = C + ox * ORBIT, Y = C + oy * ORBIT, X0 = C + ox * R * 0.9, Y0 = C + oy * R * 0.9
        // 繫線＋來回傳遞的訊號：外送任務、回報結果
        ctx.strokeStyle = edgeS[ebk(0.35 + 0.5 * t)]; ctx.lineWidth = 0.6
        ctx.beginPath(); ctx.moveTo(X0, Y0); ctx.lineTo(X, Y); ctx.stroke()
        const q1 = frac(time * (0.6 + 0.05 * k) + k * 0.37), q2 = satQ[k], alpha = 0.3 + 0.7 * t
        ctx.fillStyle = brightF[bk(alpha)]
        ctx.beginPath()
        ctx.moveTo(X0 + (X - X0) * q1 + 0.9, Y0 + (Y - Y0) * q1); ctx.arc(X0 + (X - X0) * q1, Y0 + (Y - Y0) * q1, 0.9, 0, TAU)
        ctx.moveTo(X + (X0 - X) * q2 + 1.1, Y + (Y0 - Y) * q2); ctx.arc(X + (X0 - X) * q2, Y + (Y0 - Y) * q2, 1.1, 0, TAU)
        ctx.fill()
        ctx.globalCompositeOperation = 'lighter'
        ctx.globalAlpha = Math.min(1, alpha * 1.3)
        ctx.drawImage(brightImg, X - 6, Y - 6, 12, 12)
        ctx.globalAlpha = 1
        ctx.globalCompositeOperation = 'source-over'
        // 小星團：幾顆點在自己的小軌道上轉
        for (let j = 0; j < 4; j++) {
          const th = time * (1.6 + 0.2 * k) + j * TAU / 4 + k
          ctx.fillStyle = dotF[bk(alpha * (0.6 + 0.4 * Math.sin(th)))]
          ctx.beginPath(); ctx.arc(X + Math.cos(th) * 3.2, Y + Math.sin(th) * 1.9, 0.75, 0, TAU); ctx.fill()
        }
        ctx.fillStyle = brightF[bk(alpha)]
        ctx.beginPath(); ctx.arc(X, Y, 1.3, 0, TAU); ctx.fill()
      }
    }

    const dotIdx = Array.from({ length: B }, () => [])
    function render(ctx) {
      const td = time - doneStart, doneAct = status === 'done' && td >= 0 && td < 4
      let conv = 0, scl = 1, order = 0, flash = 0
      if (doneAct) {
        // 收斂 → 結晶閃光 → 整齊排列 → 放鬆
        if (td < 0.7) { conv = (td / 0.7) ** 2; scl = 1 - 0.55 * conv }
        else {
          const u = td - 0.7
          scl = 1 - 0.55 * Math.exp(-u * 5) * Math.cos(u * 11)
          flash = Math.exp(-u * 3.2)
          order = u < 0.35 ? ease(u / 0.35) : td < 2.6 ? 1 : Math.max(0, 1 - ease((td - 2.6) / 1.3))
        }
      }
      order = Math.max(order, 0.75 * eventEnv(EV_CONDENSE))
      const rewire = eventEnv(EV_REWIRE)

      const drift = Math.sin(time / 29) * 0.5 + Math.sin(time / 47 + 2) * 0.5
      const amp = (0.075 + 0.025 * drift + 0.05 * wk) * (1 - order)
      const rip = 0.08 * wk * (1 - order)
      const sw = 0.45 * wk * Math.sin(time * 0.5 + 0.3 * drift)
      const beat = at > 0.01 ? beatEnv() : 0
      const bulge = 0.12 * wS, reach = at * (0.38 + 0.3 * beat)
      const gA = (1 + 0.2 * wS) * (0.92 + 0.08 * drift)
      const T = flow

      // 旋轉：自轉(yaw) → 傾斜(漂移) → 朝注視方向轉頭
      const tilt = 0.35 + 0.18 * Math.sin(time / 41)
      const hy = Math.atan2(gx, gz) * 0.55, hp = Math.asin(clamp(gy, -1, 1)) * 0.55
      const cY = Math.cos(yaw), sY = Math.sin(yaw), cT = Math.cos(tilt + hp), sT = Math.sin(tilt + hp), cH = Math.cos(hy), sH = Math.sin(hy)

      for (let i = 0; i < N; i++) {
        let ux = bx[i], uy = by[i], uz = bz[i]
        if (order > 0) { ux += (lx[i] - ux) * order; uy += (ly[i] - uy) * order; uz += (lz[i] - uz) * order }
        // 低頻 3D 噪聲：sin 疊加在物體空間，表面像在呼吸流動
        const n = 0.5 * Math.sin(2.3 * ux + 1.1 * uz + 0.7 * T) + 0.3 * Math.sin(3.1 * uy - 2.2 * ux + 1.1 * T + 1)
          + 0.2 * Math.sin(4.3 * uz + 2.7 * uy - 1.6 * T + seed[i] * 0.3)
        const x1 = ux * cY + uz * sY, z1 = -ux * sY + uz * cY
        const y2 = uy * cT - z1 * sT, z2 = uy * sT + z1 * cT
        const wx = x1 * cH + z2 * sH, wz = -x1 * sH + z2 * cH, wy = y2
        vx[i] = wx; vy[i] = wy; vz[i] = wz
        const gd = wx * gx + wy * gy + wz * gz, f = gd > 0 ? gd * gd * gd : 0
        // attention 用更窄的瓣（f^2），才像「伸出去」而不是整顆變蛋形
        let r = R * (1 + amp * n) * (1 + bulge * f + reach * f * f) * scl
        if (rip > 0) r *= 1 + rip * Math.sin((1 - wz) * 8 - T * 4)   // 從正面中心往外擴的資訊波紋
        let px = wx * r, py = -wy * r
        if (sw !== 0) {
          const ang = sw * Math.max(0, 1 - Math.hypot(px, py) / R), c = Math.cos(ang), s = Math.sin(ang), t = px * c - py * s
          py = px * s + py * c; px = t
        }
        sx[i] = C + px + pullX * (0.3 + f); sy[i] = C + py + pullY * (0.3 + f)
      }

      const hr = R * 1.5 * scl, halo = ctx.createRadialGradient(C, C, 0, C, C, hr)
      halo.addColorStop(0, rgba(colNow, 46 / 255)); halo.addColorStop(0.6, rgba(colNow, 18 / 255)); halo.addColorStop(1, rgba(colNow, 0))
      ctx.fillStyle = halo
      ctx.beginPath(); ctx.arc(C, C, hr, 0, TAU); ctx.fill()
      drawSatellites(ctx, false)

      // 連線：正面才畫（背面透過點雲看只是雜訊）；被訊號走過的用亮線（思考路徑殘影）
      for (const l of lineBuckets) l.length = 0
      const edgeBase = 1 - 0.6 * rewire
      for (let e = 0; e < NE; e++) {
        const a = ea[e], b = eb[e], d = (vz[a] + vz[b]) * 0.5
        if (d < -0.05) continue
        const t = (d + 0.05) / 1.05, h = heat[e]
        const bi = h > 0.12 ? EB + ebk(h * (0.35 + 0.65 * t)) : ebk((0.1 + 0.9 * t * t) * edgeBase * (0.75 + 0.5 * conv))
        addSeg(bi, sx[a], sy[a], sx[b], sy[b])
      }
      if (rewire > 0.02)
        for (let e = 0; e < xa.length; e++) {
          const a = xa[e], b = xb[e], d = (vz[a] + vz[b]) * 0.5
          if (d >= 0) addSeg(ebk(rewire * d * 0.9), sx[a], sy[a], sx[b], sy[b])
        }
      if (conv > 0)
        for (let i = 0; i < N; i += 3) if (vz[i] > 0.1) addSeg(EB + ebk(conv * vz[i]), sx[i], sy[i], C, C)   // 所有路徑匯聚到中心
      ctx.lineCap = 'round'
      for (let b = 0; b < EB * 2; b++) {
        const l = lineBuckets[b]
        if (!l.length) continue
        const hot = b >= EB
        ctx.globalCompositeOperation = hot ? 'lighter' : 'source-over'
        ctx.strokeStyle = hot ? hotS[b - EB] : edgeS[b]; ctx.lineWidth = hot ? 0.9 : 0.7
        ctx.beginPath()
        for (let k = 0; k < l.length; k += 4) { ctx.moveTo(l[k], l[k + 1]); ctx.lineTo(l[k + 2], l[k + 3]) }
        ctx.stroke()
      }
      ctx.globalCompositeOperation = 'source-over'

      // 點：依 alpha 分桶一條 path 填；alpha 隨深度遞增，桶由暗到亮畫≈由後往前，免排序
      for (const l of dotIdx) l.length = 0
      for (let i = 0; i < N; i++) {
        const t = (vz[i] + 1) / 2, f = fire[i]
        const gd = vx[i] * gx + vy[i] * gy + vz[i] * gz, foc = gd > 0 ? gd * gd * gd : 0
        // 注意游標時：看著的那側更亮更大、另一側暗下去，對比才看得出「在看哪裡」
        const look = 1 - 0.45 * wS * (1 - Math.max(0, gd))
        const a = Math.min(1, (0.08 + 0.92 * t * t) * gA * look * (1 + 0.6 * wS * foc) + f * 0.7)
        dotIdx[bk(a)].push(i, 0.35 + 0.75 * t + 0.6 * f + 0.25 * order * t + 0.45 * wS * foc)
      }
      for (let b = 0; b < B; b++) {
        const l = dotIdx[b]
        if (!l.length) continue
        ctx.fillStyle = dotF[b]
        ctx.beginPath()
        for (let k = 0; k < l.length; k += 2) { const i = l[k], rad = l[k + 1]; ctx.moveTo(sx[i] + rad, sy[i]); ctx.arc(sx[i], sy[i], rad, 0, TAU) }
        ctx.fill()
      }

      // 突觸放電＋訊號脈衝：光暈貼圖用 lighter 疊加，重疊處自然變亮
      ctx.globalCompositeOperation = 'lighter'
      for (let i = 0; i < N; i++) {
        const f = fire[i]
        if (f < 0.15 || vz[i] < -0.2) continue
        const gr = 2 + 4 * f
        ctx.globalAlpha = f * (0.45 + 0.55 * (vz[i] + 1) / 2)
        ctx.drawImage(fireKind[i] === 1 ? redImg : sparkImg, sx[i] - gr, sy[i] - gr, gr * 2, gr * 2)
      }
      for (let p = 0; p < MAXP; p++) {
        if (!pAlive[p]) continue
        const a = pFrom[p], b = pTo[p], q = pProg[p], d = vz[a] + (vz[b] - vz[a]) * q
        if (d < -0.2) continue
        const X = sx[a] + (sx[b] - sx[a]) * q, Y = sy[a] + (sy[b] - sy[a]) * q, al = 0.4 + 0.6 * (d + 1) / 2
        ctx.globalAlpha = al
        ctx.drawImage(pKind[p] === 1 ? redImg : sparkImg, X - 3.6, Y - 3.6, 7.2, 7.2)
        ctx.fillStyle = pKind[p] === 1 ? redF[bk(al)] : brightF[bk(al)]
        ctx.beginPath(); ctx.arc(X, Y, 0.95, 0, TAU); ctx.fill()
      }

      // 意識核心：idle 微弱呼吸、working 不規則跳動、attention 跟心跳、done 結晶閃光
      const think = 0.5 + 0.5 * Math.sin(time * 9.1) * Math.sin(time * 3.7 + 1)
      const lvl = 0.2 + 0.06 * Math.sin(time * 0.9) + wk * (0.25 + 0.4 * think) + at * 0.55 * beat
      const coreR = 6 + 6 * lvl + flash * 26
      const cpx = C + gx * 5 * (1 - order) + pullX, cpy = C - gy * 5 * (1 - order) + pullY
      const cg = ctx.createRadialGradient(cpx, cpy, 0, cpx, cpy, coreR)
      cg.addColorStop(0, 'rgba(255,255,255,1)'); cg.addColorStop(0.25, rgba(bright, 200 / 255))
      cg.addColorStop(0.55, rgba(colNow, 70 / 255)); cg.addColorStop(1, rgba(colNow, 0))
      ctx.globalAlpha = Math.min(1, lvl + flash)
      ctx.fillStyle = cg
      ctx.beginPath(); ctx.arc(cpx, cpy, coreR, 0, TAU); ctx.fill()
      ctx.globalAlpha = 1
      ctx.globalCompositeOperation = 'source-over'

      drawSatellites(ctx, true)

      ctx.strokeStyle = rgba(mix(colNow, WHITE, 0.25), 1); ctx.lineWidth = 1.6
      if (at > 0.05) {
        const tb = (time - beatStart) % 1.05
        ring(ctx, cpx, cpy, tb / 0.9, at)
        ring(ctx, cpx, cpy, (tb - 0.24) / 0.9, at * 0.7)
      }
      if (flash > 0.01) ring(ctx, C, C, (td - 0.7) / 1.1, 1)
      ctx.globalAlpha = 1
    }

    return {
      setState(s, n) {
        s = s || 'idle'
        agents = clamp(n | 0, 0, 8)
        if (s === status) return
        if (s === 'done') doneStart = time
        if (s === 'attention') { beatStart = time; prevBeatT = 10 }
        status = s
        nextEvent = Math.min(nextEvent, time + 1.5)
      },
      frame(ctx, t, dt, cursor) {
        time = t
        advance(dt, cursor)
        render(ctx)
      },
      // working／attention、平滑權重未收斂、顏色過渡中、done 收斂動畫 4 秒內都算轉場
      busy() {
        // attention 只在進入後 8 秒算忙碌：沒人處理時可能掛一整晚，之後用閒置幀率
        return status === 'working' || (status === 'attention' && time - beatStart < 8)
          || Math.abs((status === 'working' ? 1 : 0) - wk) > 0.05 || Math.abs((status === 'attention' ? 1 : 0) - at) > 0.05 || colT < 1
          || (status === 'done' && time - doneStart < 4)
      },
      destroy() {},
    }
  },
}
