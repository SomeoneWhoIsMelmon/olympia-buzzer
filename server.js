const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 31 * 1024 * 1024 });
const PORT = process.env.PORT || 3000;
const rooms = new Map(); // Starter version: in-memory; rooms reset when server restarts.
const playerPingIntervalMs = 5000;
const playerPingTimeoutMs = 3000;
const reactionWindowMs = 500;
const reactionOpenLeadMs = 300;
const reactionClockToleranceMs = 300;
const correctCooldownMs = 1000;
const defaultIntroCredits = {
  title: 'BAN TỔ CHỨC CUỘC THI XIN CHÂN THÀNH CẢM ƠN:',
  entries: [
    { role: 'CHỈ ĐẠO, TỔ CHỨC SẢN XUẤT:', name: "Đinh Nguyễn Tùng Lâm\nNguyễn Hoàng Hải\nHoang Van Thu's Olympia Club" },
    { role: 'CỐ VẤN CHƯƠNG TRÌNH:', name: 'Đinh Nguyễn Tùng Lâm\nNguyễn Hoàng Hải' },
    { role: 'PHỤ TRÁCH CÂU HỎI:', name: 'Vũ Nguyễn Đức Lân\nNguyễn Đình Vinh\nĐào Quang Hiếu\nNguyễn Minh Dũng\nNguyễn Quỳnh Anh\nPhan Trí Tuấn Kiệt' },
    { role: 'KỸ THUẬT:', name: 'Đinh Nguyễn Tùng Lâm' },
    { role: 'TRUYỀN THÔNG:', name: "Hoang Van Thu's Olympia Club" },
    { role: 'ĐỊA ĐIỂM THI ĐẤU:', name: 'Trà chanh Bụi phố - 100 Mạc Đĩnh Chi' },
    { role: 'ÂM THANH:', name: 'Nhạc sĩ Lưu Hà An\nNhạc sĩ Hoàng Vân' },
    { role: 'XIN CHÂN THÀNH CẢM ƠN:', name: 'BAN GIÁM HIỆU\nTrường THPT chuyên Hoàng Văn Thụ' },
    { role: 'CẢM ƠN CÁC NHÀ TÀI TRỢ:', name: '- Insert nhà tài trợ 1\n- Insert nhà tài trợ 2\n- Insert nhà tài trợ 3' },
  ],
  production: 'Sản xuất tháng 12/2026',
  copyright: 'BẢN QUYỀN CHƯƠNG TRÌNH THUỘC VỀ ĐÀI TRUYỀN HÌNH VIỆT NAM',
};
const introCreditSlots = 10;
function editableIntroCredits(credits = defaultIntroCredits) {
  const entries = Array.from({ length: introCreditSlots }, (_, index) => credits.entries[index] ?? { role: '', name: '' });
  return { ...credits, entries };
}
const introMediaNames = ['IntroKD', 'IntroVCNV', 'IntroTT', 'IntroVD', 'Intro', null, null, 'Wait'];
const introMediaDefaults = Array.from({ length: 16 }, (_, slot) => {
  const name = introMediaNames[slot];
  if (!name) return null;
  const filePath = path.join(__dirname, 'public', 'DoHoa', `${name}.mp4`);
  if (!fs.existsSync(filePath)) return null;
  const data = fs.readFileSync(filePath);
  return { name: `${name}.mp4`, type: 'video/mp4', size: data.length, data };
});

const publicDirectory = path.join(__dirname, 'public');
const musicDirectory = path.join(publicDirectory, 'Olympia Music');
const musicVersions = new Map(fs.readdirSync(musicDirectory, { withFileTypes: true })
  .filter(entry => entry.isFile())
  .map(({ name }) => [name, crypto.createHash('sha256').update(fs.readFileSync(path.join(musicDirectory, name))).digest('hex').slice(0, 16)]));

app.get('/projector-audio-versions', (_req, res) => {
  res.set('Cache-Control', 'no-cache').json(Object.fromEntries(musicVersions));
});
app.use(express.static(publicDirectory, {
  setHeaders(res, filename) {
    const relative = path.relative(publicDirectory, filename).split(path.sep).join('/');
    const version = path.dirname(filename) === musicDirectory && musicVersions.get(path.basename(filename));
    const versionedMusic = version && res.req.query.v === version;
    const versionedImage = /^(?:DoHoa\/Background|images\/(?:birch-bark-realistic|ivy-green-realistic))\.[a-f0-9]{12}\.webp$/.test(relative);
    if (versionedMusic || versionedImage) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  }
}));
app.get('/projector', (_req, res) => res.sendFile(path.join(publicDirectory, 'index.html')));
app.get('/health', (_req, res) => res.json({ ok: true, rooms: rooms.size }));
app.get('/rooms/:code/speed-media/:assetId', (req, res) => {
  const media = rooms.get(req.params.code)?.speedQuestion?.media;
  if (!media || media.assetId !== req.params.assetId) return res.status(404).set('Cache-Control', 'no-store').end();
  res.set({
    'Cache-Control': 'private, max-age=3600, immutable',
    'Content-Type': media.type,
    'Content-Disposition': 'attachment',
    'Content-Security-Policy': "sandbox; default-src 'none'",
    'X-Content-Type-Options': 'nosniff'
  });
  res.send(media.data);
});

const code = () => crypto.randomBytes(3).toString('hex').toUpperCase();
const clean = (s, max = 24) => String(s || '').trim().replace(/[<>]/g, '').slice(0, max);
function scoreboardPlayerIds(room) {
  const remaining = new Set(room.players.keys());
  const ordered = (room.scoreboardOrder || []).filter(id => remaining.delete(id));
  return [...ordered, ...remaining];
}
function activeBuzzerWindowId(room, now = Date.now(), includeScheduled = false) {
  if (!room.buzzerWindowId || room.buzzerCountdownDeadline) return null;
  if (!includeScheduled && room.buzzerOpensAt > now) return null;
  if (room.roundMode === 'obstacle') return room.obstacleStarted && !room.obstacleSolved ? room.buzzerWindowId : null;
  if (room.status !== 'playing') return null;
  if (room.roundMode === 'bonus' && !room.bonusStarted) return room.bonusArmed ? room.buzzerWindowId : null;
  return room.deadline > now || room.reactionJudging?.deadline > now ? room.buzzerWindowId : null;
}
function cancelReactionJudging(room) {
  if (room.reactionJudging) clearTimeout(room.reactionJudging.timer);
  room.reactionJudging = null;
}
function prepareBuzzerWindow(room, opensAt = Date.now() + (room.reactionBuzzerEnabled ? reactionOpenLeadMs : 0), reactionMode = room.reactionBuzzerEnabled) {
  cancelReactionJudging(room);
  room.buzzerWindowId = crypto.randomUUID();
  room.buzzerReactionMode = Boolean(reactionMode);
  room.buzzerOpensAt = opensAt;
}
function publicRoom(room) {
  return {
    code: room.code, status: room.status, duration: room.duration, question: room.question || '', playerJoinLocked: Boolean(room.playerJoinLocked),
    obstacleSolved: Boolean(room.obstacleSolved),
    openingCorrectUntil: room.openingCorrectUntil ?? 0,
    finishCorrectUntil: room.finishCorrectUntil ?? 0,
    finishQuestionCount: room.finishQuestionSequence?.length || 0, finishQuestionPointsSequence: (room.finishQuestionSequence || []).map(question => question.points), finishAllowFortyQuestionFour: Boolean(room.finishAllowFortyQuestionFour), finishQuestionIndex: room.finishQuestionIndex,
    finishQuestionPoints: Number.isInteger(room.finishQuestionIndex) ? room.finishQuestionSequence?.[room.finishQuestionIndex]?.points ?? null : null,
    finishEndingQuestionPoints: room.finishEndingQuestionPoints ?? null,
    finishSelectionResetPending: Boolean(room.finishSelectionResetTimer),
    finishQuestionTimer: room.finishQuestionTimer || null, openingQuestionTimer: room.openingQuestionTimer || null,
    finishPlayerId: room.finishPlayerId || null, finishNshv: Boolean(room.finishNshv), finishStealPending: Boolean(room.finishStealPending),
    projectorVolume: room.projectorVolume, projectorQuestionGradient: room.projectorQuestionGradient ?? 'peach-blossom',
    olympiaUi: Boolean(room.olympiaUi),
    allVidInPlayers: Boolean(room.allVidInPlayers), playerOverlaySound: Boolean(room.playerOverlaySound),
    projectorAnswersVisible: Boolean(room.projectorAnswersVisible),
    speedQuestionOpened: Boolean(room.speedQuestion), speedQuestion: speedQuestionState(room), obstacleGreenScreenQuestion: Boolean(room.obstacleGreenScreenQuestion),
    buzzerWindowId: activeBuzzerWindowId(room, Date.now(), true), buzzerOpensAt: room.buzzerOpensAt ?? null, reactionBuzzerEnabled: Boolean(room.reactionBuzzerEnabled), buzzerReactionMode: Boolean(room.buzzerReactionMode), reactionJudgingUntil: room.reactionJudging?.deadline ?? null, deadline: room.deadline, openingDeadline: room.openingDeadline || null, buzzerCountdownDeadline: room.buzzerCountdownDeadline || null, winnerCountdownDeadline: room.winnerCountdownDeadline || null, buzzerAlwaysOpen: room.buzzerAlwaysOpen, winnerId: room.winnerId, buzzes: room.buzzes || [],
    spotlightRound: room.spotlightRound || '', spotlightPlayerId: room.spotlightPlayerId || null,
    openingSelectionResetPending: Boolean(room.openingSelectionResetTimer),
    openingQuestionRound: room.openingQuestionRound || '', openingQuestionIndex: Number.isInteger(room.openingQuestionIndex) ? room.openingQuestionIndex : null,
    openingSelectedRoundQuestionCount: room.roundMode === 'opening' && room.spotlightRound ? room.questions.filter(question => question.round === room.spotlightRound).length : 0,
    openingQuestionMode: room.openingQuestionMode || '', openingStartArmed: Boolean(room.openingStartArmed), openingLaunchAvailable: Boolean(room.openingLaunchAvailable), openingEmptyQuestionNumber: Number.isInteger(room.openingEmptyQuestionNumber) ? room.openingEmptyQuestionNumber : null,
    summaryPresentation: room.summaryPresentation || null,
    bonusRemainingMs: room.bonusRemainingMs ?? 15000,
    bonusStarted: Boolean(room.bonusStarted), bonusArmed: Boolean(room.bonusArmed),
    bonusPlayerIds: room.bonusPlayerIds || [],
    obstacleDisplayRows: room.roundMode === 'obstacle' ? room.obstacleCourse.rows.map((row,index)=>{
      const verdict=room.obstacleVerdicts?.[index+1]||'';
      const cells=Array.isArray(row.answerCells)?row.answerCells:obstacleAnswerCells(row.answer);
      return {verdict,cells:Array.from({length:15},(_,cell)=>{
        const character=String(cells[cell]||'');
        return !character.trim()?'':verdict==='Đ'?character:'•';
      })};
    }) : [],
    roundMode: room.roundMode || 'opening', obstacleStarted: Boolean(room.obstacleStarted), obstacleSelectedRow: room.obstacleSelectedRow || null, obstacleRowsSelected: [...(room.obstacleRowsSelected || [])], obstaclePictureOpen: Boolean(room.obstaclePictureOpen), obstaclePictureRevealed: [...(room.obstaclePictureRevealed || [])], obstaclePictureEverRevealed: [...(room.obstaclePictureEverRevealed || [])], obstacleBuzzOrder: room.obstacleBuzzOrder || [],
    players: scoreboardPlayerIds(room).map(id => room.players.get(id)).map(p => ({ id: p.id, name: p.name, team: p.team, score: p.score, connected: p.connected, focused: p.focused !== false, buzzedAt: p.buzzedAt, reactionBuzzPending: Boolean(room.reactionJudging?.candidates.has(p.id)), obstacleBuzzed: Boolean(p.obstacleBuzzed), obstacleBuzzUsed: Boolean(p.obstacleBuzzUsed), obstacleBuzzJudged: Boolean(p.obstacleBuzzJudged), obstacleRetryId: p.obstacleRetryId ?? null, answerSubmitted: Boolean(p.answerSubmitted), latestAnswer: p.latestAnswer || null })),
    teams: room.teams, answerCount: room.answers.length, answersGraded: Boolean(room.answersGraded), independentTimer: { duration: room.independentTimer.duration, running: room.independentTimer.running, deadline: room.independentTimer.deadline, remainingMs: independentTimeRemaining(room.independentTimer), startedAt: room.independentTimer.startedAt }
  };
}
function emitRoom(room) {
  const state = publicRoom(room);
  const question = state.speedQuestion;
  const now = Date.now();
  if (question && room.speedQuestion.media && (!question.questionRevealAt || question.questionRevealAt > now)) {
    question.questionRevealAt = question.contestantsReady ? question.questionRevealAt || now + 500 : null;
    room.speedQuestion.questionRevealAt = question.questionRevealAt;
  }
  if (question && room.speedQuestion.media && (!question.readyAt || question.readyAt > now)) {
    question.readyAt = question.ready ? question.readyAt || now + 500 : null;
    room.speedQuestion.readyAt = question.readyAt;
  }
  io.to(room.code).emit('room:update', state);
}
function bonusAudio(room, playing) {
  io.to(`${room.code}:projector`).emit('projector:bonus:audio', { playing, offset: (15000 - (room.bonusRemainingMs ?? 15000)) / 1000 });
}
function runBonusClock(room) {
  stopTimer(room);
  room.status = 'playing'; room.winnerId = null;
  prepareBuzzerWindow(room);
  const lead = Math.max(0, room.buzzerOpensAt - Date.now());
  room.deadline = room.buzzerOpensAt + room.bonusRemainingMs;
  if (lead) room.buzzerStartTimer = setTimeout(() => { room.buzzerStartTimer = null; bonusAudio(room, true); }, lead);
  else bonusAudio(room, true);
  room.timer = setTimeout(() => {
    if (room.reactionJudging) return;
    room.bonusRemainingMs = 0; lockRoom(room, 'timeout'); emitRoom(room);
  }, lead + room.bonusRemainingMs);
  emitRoom(room);
}
function emitHostAnswers(room) { if (room.hostId) io.to(room.hostId).emit('answers:update', room.answers); }
function connectedRoomHost(room) {
  const host = io.sockets.sockets.get(room.hostId);
  return host?.connected && host.data.role === 'host' && host.data.roomCode === room.code ? host : null;
}
function emitHostPlayerPing(room, player, status, pingMs = null) {
  connectedRoomHost(room)?.emit('host:player:ping', { code: room.code, playerId: player.id, status, pingMs });
}
function measurePlayerPing(room, player) {
  if (!player.connected || player.pingProbe || !connectedRoomHost(room)) return;
  const connection = io.sockets.sockets.get(player.socketId);
  if (!connection?.connected) return;
  const probe = { socketId: connection.id };
  player.pingProbe = probe;
  const startedAt = performance.now();
  connection.timeout(playerPingTimeoutMs).emit('player:ping', error => {
    if (player.pingProbe !== probe) return;
    player.pingProbe = null;
    if (room.players.get(player.id) !== player || !player.connected || player.socketId !== probe.socketId) return;
    const pingMs = error ? null : Math.round(performance.now() - startedAt);
    emitHostPlayerPing(room, player, error ? 'timeout' : 'ok', pingMs);
  });
}
function measureRoomPings(room) {
  for (const player of room.players.values()) measurePlayerPing(room, player);
}
function obstacleBonus(room) { return 70 - 10 * Math.max(room.obstacleRowsSelected?.size || 0, room.obstaclePictureEverRevealed?.size || 0, Object.keys(room.obstacleVerdicts || {}).length); }
function openAllObstacle(room) {
  room.obstaclePictureRevealed = new Set(['1', '2', '3', '4', '5']);
  for (const tileId of room.obstaclePictureRevealed) room.obstaclePictureEverRevealed.add(tileId);
  for (let row = 1; row <= 5; row++) {
    room.obstacleVerdicts[row] = 'Đ';
    io.to(`${room.code}:projector`).emit('projector:obstacle:verdict', { row, verdict: 'Đ' });
  }
}
function obstacleAnswerCells(answer = '') { const cells = Array(15).fill(''); for (const [index, character] of Array.from(String(answer)).entries()) { if (index >= 15) break; cells[index] = character; } return cells; }
function obstacleAnswerRows(room) {
  return room.obstacleCourse.rows.map(row => Array.isArray(row.answerCells) ? row.answerCells.slice(0, 15) : obstacleAnswerCells(row.answer));
}
function emitProjectorObstacleAnswers(room, target = `${room.code}:projector`) {
  io.to(target).emit('projector:obstacle:answers', { rows: obstacleAnswerRows(room), verdicts: room.obstacleVerdicts || {} });
}
function mcObstacleAnswers(room) {
  if (room.roundMode !== 'obstacle') return null;
  const { fullAnswer, keyword } = room.obstacleCourse;
  if (!room.obstacleStarted) return { fullAnswer };
  return { rows: obstacleAnswerRows(room), fullAnswer, keyword };
}
function emitMcObstacleAnswers(room) {
  const answers = mcObstacleAnswers(room);
  if (answers) io.to(`${room.code}:mc`).emit('mc:obstacle:answers', answers);
}
function cancelPlayerAnswerReveal(room) {
  clearTimeout(room.playerAnswerRevealTimer);
  room.playerAnswerRevealTimer = null;
}
function hideProjectorAnswers(room) {
  cancelPlayerAnswerReveal(room);
  room.projectorAnswersVisible = false;
  io.to(room.code).emit('projector:answer:hide');
}
function resetRoomAnswers(room) {
  room.answers = [];
  room.answersGraded = false;
  for (const player of room.players.values()) { player.latestAnswer = null; player.answerSubmitted = false; }
}
function clearRoomAnswers(room) {
  resetRoomAnswers(room);
  hideProjectorAnswers(room);
  emitRoom(room);
  emitHostAnswers(room);
}
function emitDatabaseQuestionsUpdate(room) {
  if (room.hostId) io.to(room.hostId).emit('host:database:questions:update', room.questions);
  emitRoom(room);
}
function emitHostSpeedQuestions(room) {
  if (!room.hostId) return;
  io.to(room.hostId).emit('host:database:speed-questions:update', room.speedQuestions.map(slot => ({
    prompt: slot.prompt,
    answer: slot.answer,
    media: slot.media ? { name: slot.media.name, type: slot.media.type, size: slot.media.size } : null
  })));
}
function sendPlayerPresentation(room, target = `${room.code}:players`) {
  const presentation = room.presentation;
  if (presentation && (presentation.legacy || (room.allVidInPlayers && presentation.video))) {
    io.to(target).emit('player:overlay:media', presentation.payload);
  } else {
    io.to(target).emit('player:overlay:close');
  }
}
function setAllVidInPlayers(room, enabled) {
  room.allVidInPlayers = enabled;
  if (!enabled && !room.presentation?.legacy) room.playerOverlaySound = false;
  if (room.presentation && !room.presentation.legacy) sendPlayerPresentation(room);
}
function closePresentation(room) {
  if (!room.presentation) return;
  const event = room.presentation.intro ? 'projector:intro:hide' : 'projector:overlay:close';
  room.presentation = null;
  if (!room.allVidInPlayers) room.playerOverlaySound = false;
  io.to(`${room.code}:projector`).emit(event);
  sendPlayerPresentation(room);
  emitRoom(room);
}
function playPresentation(room, slot, intro) {
  const media = room.introMedia[slot];
  if (room.presentation && room.presentation.intro !== intro) closePresentation(room);
  const payload = { ...media, playbackId: crypto.randomUUID(), startedAt: intro ? null : Date.now() };
  if (intro && media === introMediaDefaults[slot]) {
    // Let the browser request MP4 ranges instead of waiting for the entire Socket.IO attachment.
    delete payload.data;
    payload.src = `/DoHoa/${media.name}`;
  }
  room.presentation = {
    payload, intro, legacy: !intro && (slot === 5 || slot === 6),
    video: Boolean(media.youtubeId || media.type?.startsWith('video/'))
  };
  if (!room.allVidInPlayers) room.playerOverlaySound = false;
  const event = intro ? 'projector:intro:media' : 'projector:overlay:media';
  io.to(`${room.code}:projector`).emit(event, payload);
  sendPlayerPresentation(room);
  emitRoom(room);
}
function emitActiveRoundMedia(room, target) {
  const question = room.speedQuestion;
  if (question) {
    if (target === room.hostId) return;
    const audience = target || ['players', 'projector', 'mc'].map(role => `${room.code}:${role}`);
    const { assetId, name, type } = question.media || {};
    const media = assetId ? { name, type, url: `/rooms/${room.code}/speed-media/${assetId}` } : {};
    io.to(audience).emit('round:media', { id: question.id, ...media });
    return;
  }
  const media = room.roundMode === 'obstacle' ? room.obstacleCourse.media : null;
  io.to(target || room.code).emit('round:media', media ? { name: media.name, type: media.type, data: media.data } : null);
}
function speedProjectorSockets(room) {
  return io.sockets.adapter.rooms.get(`${room.code}:projector`);
}
function speedQuestionState(room) {
  const question = room.speedQuestion;
  if (!question) return null;
  const status = socketId => question.readiness.get(socketId) || 'loading';
  const players = scoreboardPlayerIds(room).map(id => room.players.get(id)).map(player => ({
    name: player.name,
    status: player.connected ? status(player.socketId) : 'disconnected'
  }));
  const projectorIds = [...(speedProjectorSockets(room) || [])];
  const projectors = Array.from({ length: question.projectorCount }, (_, index) => ({
    name: question.projectorCount === 1 ? 'Máy chiếu' : `Máy chiếu ${index + 1}`,
    status: projectorIds[index] ? status(projectorIds[index]) : 'disconnected'
  }));
  const devices = [...players, ...projectors];
  const ready = devices.length > 0 && devices.every(device => device.status === 'ready');
  const contestantsReady = players.length ? players.every(player => player.status === 'ready') : ready;
  return { id: question.id, readyAt: question.readyAt ?? null, questionRevealAt: question.questionRevealAt ?? null, answerVisible: Boolean(question.answerVisible), devices, ready, contestantsReady };
}
function independentTimeRemaining(timer, now = Date.now()) {
  return timer.running ? Math.max(0, Math.min(timer.remainingMs, timer.deadline - now)) : timer.remainingMs;
}
function stopIndependentTimer(room, keepRemaining = true) {
  const timer = room.independentTimer;
  if (timer.handle) clearTimeout(timer.handle);
  if (keepRemaining) timer.remainingMs = independentTimeRemaining(timer);
  timer.handle = null;
  timer.running = false;
  timer.deadline = null;
}
function startIndependentTimer(room, startedAt) {
  const timer = room.independentTimer;
  const start = startedAt ?? Date.now();
  if (timer.remainingMs <= 0) timer.remainingMs = timer.duration * 1000;
  timer.running = true;
  timer.startedAt = startedAt ?? timer.startedAt ?? start;
  timer.deadline = start + timer.remainingMs;
  timer.handle = setTimeout(() => {
    timer.remainingMs = 0;
    stopIndependentTimer(room);
    emitRoom(room);
  }, timer.deadline - Date.now());
}
function cancelPendingSpeedStart(room) {
  const timer = room.independentTimer;
  if (!room.speedQuestion || !timer.running || timer.startedAt <= Date.now()) return;
  stopIndependentTimer(room);
  if (timer.remainingMs === timer.duration * 1000) timer.startedAt = null;
}
function resetSpeedQuestion(room, question, media = null) {
  stopIndependentTimer(room, false);
  room.independentTimer.remainingMs = room.independentTimer.duration * 1000;
  room.independentTimer.startedAt = null;
  room.speedQuestion = question ? {
    id: crypto.randomUUID(), media, readiness: new Map(), projectorCount: speedProjectorSockets(room)?.size ?? 0
  } : null;
}
function youtubeVideoId(link) {
  if (typeof link !== 'string' || link.length > 2048) return null;
  let url;
  try { url = new URL(link.trim()); } catch { return null; }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port) return null;
  let id;
  if (url.hostname === 'youtu.be') {
    id = url.pathname.match(/^\/([^/]+)\/?$/)?.[1];
  } else if (['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(url.hostname)) {
    id = url.pathname === '/watch' ? url.searchParams.get('v') : url.pathname.match(/^\/(?:shorts|live|embed)\/([^/]+)\/?$/)?.[1];
  }
  return id && /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
}
function introMediaMetadata({ name, type, size, youtubeId }) {
  return youtubeId ? { name, youtubeId } : { name, type, size };
}
function stopTimer(room) {
  if (room.timer) clearTimeout(room.timer);
  room.timer = null;
  if (room.buzzerStartTimer) clearTimeout(room.buzzerStartTimer);
  room.buzzerStartTimer = null;
  cancelReactionJudging(room);
}
function stopOpeningTimer(room) {
  room.finishQuestionTimer = null;
  room.openingQuestionTimer = null;
  if (room.openingTimer) clearTimeout(room.openingTimer);
  room.openingTimer = null;
  room.openingDeadline = null;
  room.openingTimerKind = null;
}
function cancelOpeningSelectionReset(room) {
  clearTimeout(room.openingSelectionResetTimer);
  room.openingSelectionResetTimer = null;
}
function cancelFinishSelectionReset(room) {
  clearTimeout(room.finishSelectionResetTimer);
  room.finishSelectionResetTimer = null;
  room.finishEndingQuestionPoints = null;
}
function stopBuzzerCountdown(room) {
  if (room.buzzerCountdownTimer) clearTimeout(room.buzzerCountdownTimer);
  room.buzzerCountdownTimer = null;
  room.buzzerCountdownDeadline = null;
}
function stopWinnerCountdown(room) {
  if (room.winnerCountdownTimer) clearTimeout(room.winnerCountdownTimer);
  room.winnerCountdownTimer = null;
  room.winnerCountdownDeadline = null;
}
function resetFinishBuzzer(room) {
  stopOpeningTimer(room);
  stopTimer(room);
  stopBuzzerCountdown(room);
  stopWinnerCountdown(room);
  room.status = 'locked';
  room.deadline = null;
  room.winnerId = null;
  room.buzzes = [];
  room.roundStartedAt = null;
  for (const player of room.players.values()) player.buzzedAt = null;
}
function startWinnerCountdown(room) {
  stopWinnerCountdown(room);
  const deadline = Date.now() + 5000;
  room.winnerCountdownDeadline = deadline;
  room.winnerCountdownTimer = setTimeout(() => {
    if (room.winnerCountdownDeadline !== deadline) return;
    room.winnerCountdownTimer = null;
    room.winnerCountdownDeadline = null;
    emitRoom(room);
  }, 6000);
}
function commitObstacleBuzz(room, player, buzz) {
  player.obstacleBuzzed = true;
  player.obstacleBuzzUsed = true;
  player.obstacleBuzzJudged = false;
  player.buzzedAt = buzz.receivedAt;
  room.buzzes.push(buzz);
  room.obstacleBuzzOrder.push(buzz);
}
function finishReactionJudging(room, judging) {
  if (room.reactionJudging !== judging || room.buzzerWindowId !== judging.windowId) return;
  cancelReactionJudging(room);
  const candidates = [...judging.candidates.values()]
    .filter(buzz => room.players.has(buzz.playerId))
    .sort((a, b) => a.reactionMs - b.reactionMs || a.receivedAt - b.receivedAt);
  const winner = candidates[0];
  if (!winner) {
    if (room.roundMode === 'bonus' && room.bonusStarted) {
      if (room.bonusRemainingMs > 0) runBonusClock(room);
      else { lockRoom(room, 'timeout'); emitRoom(room); }
      return;
    }
    if (room.deadline && room.deadline <= Date.now()) lockRoom(room);
    emitRoom(room);
    return;
  }
  if (room.roundMode === 'obstacle') {
    for (const buzz of candidates) commitObstacleBuzz(room, room.players.get(buzz.playerId), buzz);
  } else if (room.roundMode === 'bonus') {
    stopTimer(room);
    room.deadline = null;
    room.status = 'won';
    room.winnerId = winner.playerId;
    room.players.get(winner.playerId).buzzedAt = winner.receivedAt;
    winner.elapsedMs = 15000 - room.bonusRemainingMs;
    room.buzzes.push(winner);
  } else {
    for (const buzz of candidates) {
      room.players.get(buzz.playerId).buzzedAt = buzz.receivedAt;
      room.buzzes.push(buzz);
    }
    room.winnerId = winner.playerId;
    if (!room.buzzerAlwaysOpen) room.status = 'won';
    if (room.openingStartArmed && room.openingQuestionRound === 'Lượt chung') room.spotlightPlayerId = winner.playerId;
    startWinnerCountdown(room);
    if (room.deadline && room.deadline <= Date.now()) lockRoom(room);
  }
  emitRoom(room);
}
function collectReactionBuzz(room, player, receivedAt, measuredReactionMs, ack) {
  const timed = room.roundMode !== 'obstacle' && Boolean(room.deadline);
  const elapsedMs = Math.max(0, receivedAt - room.buzzerOpensAt);
  const availableMs = timed ? Math.min(elapsedMs, room.deadline - room.buzzerOpensAt) : elapsedMs;
  if (!Number.isFinite(measuredReactionMs) || measuredReactionMs < 0 || measuredReactionMs > availableMs + reactionClockToleranceMs) {
    return ack({ ok: false, error: 'Thời gian phản xạ không hợp lệ. Hãy tải lại trang thí sinh nếu cần.' });
  }
  const reactionMs = Math.round(measuredReactionMs * 100) / 100;
  if (room.reactionJudging?.candidates.has(player.id)) return ack({ ok: false, error: 'Bạn đã gửi thời gian phản xạ.' });
  const buzz = { id: crypto.randomUUID(), playerId: player.id, name: player.name, team: player.team, receivedAt, elapsedMs, reactionMs };
  // Always-open rounds still accept further buzzes after the first result has been decided.
  if (room.roundMode !== 'obstacle' && room.roundMode !== 'bonus' && room.buzzerAlwaysOpen && room.buzzes.length) {
    player.buzzedAt = receivedAt;
    buzz.reactionLate = true;
    room.buzzes.push(buzz);
    emitRoom(room);
    return ack({ ok: true, alwaysOpen: true, reactionMs });
  }
  if (!room.reactionJudging) {
    const judging = { windowId: room.buzzerWindowId, deadline: receivedAt + reactionWindowMs, candidates: new Map(), timer: null };
    room.reactionJudging = judging;
    judging.timer = setTimeout(() => finishReactionJudging(room, judging), reactionWindowMs);
    if (room.roundMode === 'bonus') {
      room.bonusRemainingMs = Math.max(0, room.deadline - receivedAt);
      bonusAudio(room, false);
    }
  }
  room.reactionJudging.candidates.set(player.id, buzz);
  emitRoom(room);
  ack({ ok: true, pending: true, reactionMs });
}
function startBuzzerRound(room, duration, preserveOpening = false, opensAt = Date.now() + (room.reactionBuzzerEnabled ? reactionOpenLeadMs : 0), reactionMode = room.reactionBuzzerEnabled) {
  stopBuzzerCountdown(room);
  stopWinnerCountdown(room);
  stopTimer(room);
  if (!preserveOpening) {
    stopOpeningTimer(room);
    room.openingQuestionRound = ''; room.openingQuestionIndex = null; room.openingQuestionMode = ''; room.openingEmptyQuestionNumber = null;
    room.openingStartArmed = false;
  }
  room.duration = Math.max(1, Math.min(300, Number(duration) || room.duration || 5));
  cancelPlayerAnswerReveal(room);
  room.winnerId = null; room.buzzes = []; room.roundStartedAt = opensAt;
  resetRoomAnswers(room);
  for (const player of room.players.values()) player.buzzedAt = null;
  prepareBuzzerWindow(room, opensAt, reactionMode);
  const durationMs = Math.ceil(room.duration * 1000);
  const deadline = opensAt + durationMs;
  room.status = 'playing'; room.deadline = deadline;
  const closeBuzzer = () => {
    if (room.deadline !== deadline || !['playing', 'won'].includes(room.status)) return;
    const remainingMs = deadline - Date.now();
    if (remainingMs > 0) {
      room.timer = setTimeout(closeBuzzer, remainingMs);
      return;
    }
    if (room.reactionJudging) return;
    if (room.roundMode === 'opening' && (room.openingQuestionRound || room.spotlightRound) === 'Lượt chung' && room.duration === 5 && !room.winnerId && !room.buzzes.length) {
      io.to(`${room.code}:projector`).emit('projector:audio', { type: 'wrong' });
    }
    lockRoom(room);
    emitRoom(room);
  };
  room.timer = setTimeout(closeBuzzer, Math.max(0, deadline - Date.now()));
  emitRoom(room);
  emitHostAnswers(room);
}
function startDelayedBuzzer(room, duration, preserveOpening = false) {
  stopTimer(room);
  stopBuzzerCountdown(room);
  stopWinnerCountdown(room);
  if (!preserveOpening) {
    stopOpeningTimer(room);
    room.openingQuestionRound = ''; room.openingQuestionIndex = null; room.openingQuestionMode = ''; room.openingEmptyQuestionNumber = null;
    room.openingStartArmed = false;
  }
  room.status = 'locked';
  room.deadline = null;
  room.winnerId = null;
  room.buzzes = [];
  if (preserveOpening) room.spotlightPlayerId = null;
  for (const player of room.players.values()) player.buzzedAt = null;
  room.duration = Math.max(1, Math.min(300, Number(duration) || room.duration || 5));
  const countdownDeadline = Date.now() + 5000;
  room.buzzerCountdownDeadline = countdownDeadline;
  const reactionMode = room.reactionBuzzerEnabled;
  const lead = reactionMode ? reactionOpenLeadMs : 0;
  room.buzzerCountdownTimer = setTimeout(() => {
    if (room.buzzerCountdownDeadline !== countdownDeadline) return;
    room.buzzerCountdownTimer = null;
    startBuzzerRound(room, room.duration, preserveOpening, countdownDeadline, reactionMode);
  }, 5000 - lead);
  emitRoom(room);
}
function lockRoom(room, status = 'locked') { stopTimer(room); room.status = status; room.deadline = null; }
function finishRound(room, status) { lockRoom(room, status); emitRoom(room); }

function roomPasswordError(room, password, attemptsKey, mismatchError) {
  if (typeof password !== 'string' || !/^\d{6}$/.test(password)) return 'Hãy nhập mật khẩu gồm 6 chữ số.';
  const now = Date.now();
  if (!room[attemptsKey] || room[attemptsKey].expiresAt <= now) {
    room[attemptsKey] = { count: 0, expiresAt: now + 60_000 };
  }
  const attempts = room[attemptsKey];
  if (attempts.count >= 10) return 'Đã thử quá nhiều lần. Hãy thử lại sau một phút.';
  if (password === room.password) return null;
  attempts.count++;
  return mismatchError;
}

io.on('connection', socket => {
  socket.on('time:sync', (_payload, ack = () => {}) => {
    ack({ serverTime: Date.now() });
  });
  socket.on('room:peek', ({ code: rawCode } = {}, ack = () => {}) => {
    const room = rooms.get(clean(rawCode, 8).toUpperCase());
    if (!room) return ack({ ok: false, error: 'Không tìm thấy phòng.' });
    ack({ ok: true, teams: room.teams });
  });
  socket.on('projector:join', (credentials, ack = () => {}) => {
    if (typeof ack !== 'function') return;
    const { code: rawCode, password } = credentials ?? {};
    const room = typeof rawCode === 'string' ? rooms.get(rawCode.trim().toUpperCase()) : null;
    const alreadyJoined = socket.data.role === 'projector' && socket.data.roomCode === room?.code;
    if (socket.data.role && !alreadyJoined) return ack({ ok: false, error: 'Kết nối đã tham gia một phòng.' });
    const mismatchError = 'Mã phòng thi hoặc mật khẩu không đúng.';
    if (!room) return ack({ ok: false, error: mismatchError });
    const error = roomPasswordError(room, password, 'projectorAttempts', mismatchError);
    if (error) return ack({ ok: false, error });
    if (!alreadyJoined) {
      socket.join(room.code);
      socket.join(`${room.code}:projector`);
      socket.data.roomCode = room.code;
      socket.data.role = 'projector';
      if (room.speedQuestion) room.speedQuestion.projectorCount = Math.max(room.speedQuestion.projectorCount, speedProjectorSockets(room).size);
      cancelPendingSpeedStart(room);
    }
    ack({ ok: true, state: publicRoom(room) });
    emitActiveRoundMedia(room, socket.id);
    emitProjectorObstacleAnswers(room, socket.id);
    if (room.presentation) {
      const event = room.presentation.intro ? 'projector:intro:media' : 'projector:overlay:media';
      socket.emit(event, room.presentation.payload);
    }
    if (room.speedQuestion) emitRoom(room);
  });
  socket.on('mc:join', ({ code: rawCode, password } = {}, ack = () => {}) => {
    if (socket.data.role) return ack({ ok: false, error: 'Kết nối đã tham gia một phòng.' });
    const room = rooms.get(clean(rawCode, 8).toUpperCase());
    if (!room) return ack({ ok: false, error: 'Không tìm thấy phòng MC.' });
    const error = roomPasswordError(room, password, 'mcAttempts', 'Mật khẩu MC không đúng.');
    if (error) return ack({ ok: false, error });
    socket.data.roomCode = room.code;
    socket.data.role = 'mc';
    socket.join(room.code);
    socket.join(`${room.code}:mc`);
    ack({ ok: true, state: publicRoom(room), answer: room.mcAnswer || '', message: room.mcMessage || '', obstacleAnswers: mcObstacleAnswers(room) });
    emitActiveRoundMedia(room, socket.id);
  });
  socket.on('host:mc:answer', ({ answer } = {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room) || typeof answer !== 'string' || answer.length > 5000 || answer === room.mcAnswer) return;
    room.mcAnswer = answer;
    io.to(`${room.code}:mc`).emit('mc:answer', answer);
  });
  socket.on('host:mc:message', ({ message } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    if (typeof message !== 'string' || !message.trim() || message.length > 500) {
      return ack({ ok: false, error: 'Tin nhắn phải có từ 1 đến 500 ký tự.' });
    }
    room.mcMessage = message.trim();
    io.to(`${room.code}:mc`).emit('mc:message', room.mcMessage);
    ack({ ok: true });
  });
  socket.on('host:create', ({ hostName, duration, teams, seasonPassword } = {}, ack = () => {}) => {
    if (socket.data.role) return ack({ ok: false, error: 'Kết nối đã tham gia một phòng.' });
    if (seasonPassword !== 'HOCTanXuan2027') return ack({ ok: false, error: 'Mật khẩu mùa giải không đúng.' });
    let roomCode; do { roomCode = code(); } while (rooms.has(roomCode));
    const room = {
      code: roomCode, hostId: socket.id, hostName: clean(hostName, 24) || 'Host', question: '', projectorVolume: 1, obstacleVerdicts: {}, obstacleStarted: false, obstacleSelectedRow: null, obstacleRowsSelected: new Set(), obstaclePictureOpen: false, obstaclePictureRevealed: new Set(), obstaclePictureEverRevealed: new Set(), obstacleBuzzOrder: [],
      duration: Math.max(1, Math.min(300, Number(duration) || 5)),
      obstacleSolved: false,
      buzzerAlwaysOpen: true, buzzerWindowId: null, reactionBuzzerEnabled: true, buzzerReactionMode: false, buzzerOpensAt: null, reactionJudging: null,
      playerJoinLocked: false,
      teams: Array.isArray(teams) ? teams.slice(0, 12).map(t => clean(t, 20)).filter(Boolean) : ['Đội 1', 'Đội 2'],
      players: new Map(), answers: [], buzzes: [], questions: [], introMedia: introMediaDefaults.slice(), speedQuestions: Array.from({ length: 4 }, () => ({ prompt: '', answer: '', media: null })), obstacleCourse: { rows: Array.from({ length: 4 }, () => ({ answer: '', answerCells: Array(15).fill(''), question: '' })), keyword: '', keywordQuestion: '', fullAnswer: '', media: null }, finishRounds: Array.from({ length: 4 }, () => Array.from({ length: 7 }, () => ({ question: '', answer: '' }))), finishQuestionSequence: [], finishQuestionRound: null, finishQuestionIndex: null, finishQuestionPoints: null, finishAllowFortyQuestionFour: false, finishPlayerId: null, finishStealPending: false, finishStealNshv: false, roundMode: 'intro', activeSpeedQuestionSlot: null, databaseAccessToken: null, spotlightRound: '', spotlightPlayerId: null, openingQuestionRound: '', openingQuestionIndex: null, openingQuestionMode: '', openingStartArmed: false, openingEmptyQuestionNumber: null, openingDeadline: null, openingTimer: null, openingTimerKind: null, roundStartedAt: null, status: 'waiting', deadline: null, timer: null, buzzerCountdownDeadline: null, buzzerCountdownTimer: null, winnerCountdownDeadline: null, winnerCountdownTimer: null, winnerId: null, independentTimer: { duration: 60, remainingMs: 60000, deadline: null, startedAt: null, handle: null }
    };
    if (!room.teams.length) room.teams = ['Đội 1', 'Đội 2'];
    room.hostResumeToken = crypto.randomBytes(32).toString('hex');
    room.password = String(crypto.randomInt(100000, 1000000));
    rooms.set(roomCode, room); socket.join(roomCode);
    socket.data.roomCode = roomCode; socket.data.role = 'host';
    ack({ ok: true, code: roomCode, password: room.password, resumeToken: room.hostResumeToken, state: publicRoom(room), introMcName: room.hostName, introCredits: editableIntroCredits() });
  });

  socket.on('host:rejoin', ({ code: rawCode, resumeToken } = {}, ack = () => {}) => {
    const room = rooms.get(clean(rawCode, 8).toUpperCase());
    if (!room || typeof resumeToken !== 'string' || !room.hostResumeToken || room.hostResumeToken !== resumeToken) {
      return ack({ ok: false, error: 'Phiên Host đã hết hiệu lực hoặc phòng không còn tồn tại.' });
    }
    if (socket.data.role && !isHost(room)) return ack({ ok: false, error: 'Kết nối đã tham gia một phòng.' });
    const previousHost = io.sockets.sockets.get(room.hostId);
    if (previousHost && previousHost !== socket && previousHost.data.role === 'host' && previousHost.data.roomCode === room.code) {
      previousHost.leave(room.code);
      delete previousHost.data.roomCode;
      delete previousHost.data.role;
      previousHost.emit('host:replaced');
    }
    room.hostId = socket.id; socket.join(room.code); socket.data.roomCode = room.code; socket.data.role = 'host';
    ack({ ok: true, password: room.password, state: publicRoom(room), answers: room.answers, activeSpeedQuestionSlot: room.activeSpeedQuestionSlot, mcAnswer: room.mcAnswer, introMcName: room.introMcName ?? room.hostName, introCredits: editableIntroCredits(room.introCredits) });
    measureRoomPings(room);
    emitActiveRoundMedia(room, socket.id);
  });
  socket.on('host:database:token', (_payload, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    room.databaseAccessToken ||= crypto.randomBytes(32).toString('hex');
    ack({ ok: true, token: room.databaseAccessToken });
  });
  socket.on('host:database:join', ({ code: rawCode, token } = {}, ack = () => {}) => {
    const room = rooms.get(clean(rawCode, 8).toUpperCase());
    if (!room || typeof token !== 'string' || !/^[a-f0-9]{64}$/i.test(token) || !room.databaseAccessToken) return ack({ ok: false, error: 'Không có quyền truy cập Database.' });
    const supplied = Buffer.from(token, 'hex');
    const expected = Buffer.from(room.databaseAccessToken, 'hex');
    if (!crypto.timingSafeEqual(supplied, expected)) return ack({ ok: false, error: 'Không có quyền truy cập Database.' });
    socket.data.roomCode = room.code;
    socket.data.role = 'database';
    socket.data.databaseToken = token;
    ack({ ok: true, code: room.code });
  });

  function attachPlayer(room, player) {
    room.speedQuestion?.readiness.delete(player.socketId);
    player.socketId = socket.id;
    player.connected = true;
    player.focused = true;
    player.pingProbe = null;
    socket.data.roomCode = room.code;
    socket.data.role = 'player';
    socket.data.playerId = player.id;
    socket.join(room.code);
    socket.join(`${room.code}:players`);
    cancelPendingSpeedStart(room);
    emitHostPlayerPing(room, player, 'pending');
  }

  socket.on('player:join', ({ code: rawCode, name, team } = {}, ack = () => {}) => {
    if (socket.data.role) return ack({ ok: false, error: 'Kết nối đã tham gia một phòng.' });
    const room = rooms.get(clean(rawCode, 8).toUpperCase());
    if (!room) return ack({ ok: false, error: 'Mã phòng không hợp lệ.' });
    if (room.playerJoinLocked) return ack({ ok: false, error: 'Host đã khóa phòng. Hãy chờ Host mở khóa để tham gia.' });
    if ((room.deadline && Date.now() < room.deadline) || (room.speedQuestion && room.independentTimer.running)) return ack({ ok: false, error: 'Lượt đang diễn ra, Host tạm khóa người chơi mới.' });
    const playerName = clean(name, 24);
    if (!playerName) return ack({ ok: false, error: 'Bạn cần nhập tên.' });
    const chosenTeam = room.teams.includes(team) ? team : room.teams[0];
    const player = { id: crypto.randomUUID(), resumeToken: crypto.randomBytes(32).toString('hex'), name: playerName, team: chosenTeam, score: 0, buzzedAt: null, obstacleBuzzed: false, obstacleBuzzUsed: false, obstacleBuzzJudged: false, answerSubmitted: false, latestAnswer: null };
    room.players.set(player.id, player);
    attachPlayer(room, player);
    ack({ ok: true, playerId: player.id, resumeToken: player.resumeToken, state: publicRoom(room) });
    emitRoom(room);
    measurePlayerPing(room, player);
    emitActiveRoundMedia(room, socket.id);
    sendPlayerPresentation(room, socket.id);
  });

  socket.on('player:resume', ({ code: rawCode, playerId, resumeToken } = {}, ack = () => {}) => {
    const room = rooms.get(clean(rawCode, 8).toUpperCase());
    const player = room?.players.get(playerId);
    if (!player || typeof resumeToken !== 'string' || player.resumeToken !== resumeToken) {
      return ack({ ok: false, error: 'Phiên thí sinh đã hết hiệu lực. Hãy vào phòng lại.' });
    }
    if (socket.data.role && (socket.data.playerId !== player.id || socket.data.roomCode !== room.code)) {
      return ack({ ok: false, error: 'Kết nối đã tham gia một phòng.' });
    }
    const previousSocket = io.sockets.sockets.get(player.socketId);
    if (previousSocket && previousSocket !== socket) {
      previousSocket.leave(room.code);
      previousSocket.leave(`${room.code}:players`);
      delete previousSocket.data.playerId;
      delete previousSocket.data.role;
      delete previousSocket.data.roomCode;
      previousSocket.emit('player:kicked', { resumedElsewhere: true });
    }
    attachPlayer(room, player);
    ack({ ok: true, playerId: player.id, state: publicRoom(room) });
    emitRoom(room);
    measurePlayerPing(room, player);
    emitActiveRoundMedia(room, socket.id);
    sendPlayerPresentation(room, socket.id);
  });

  socket.on('round:media:status', ({ id, status } = {}) => {
    const room = rooms.get(socket.data.roomCode);
    const question = room?.speedQuestion;
    if (!question || question.id !== id || !['ready', 'loading', 'error'].includes(status)) return;
    const isPlayer = socket.data.role === 'player' && room.players.get(socket.data.playerId)?.socketId === socket.id;
    const isProjector = socket.data.role === 'projector' && socket.rooms.has(`${room.code}:projector`);
    if ((!isPlayer && !isProjector) || question.readiness.get(socket.id) === status) return;
    question.readiness.set(socket.id, status);
    if (status !== 'ready') cancelPendingSpeedStart(room);
    emitRoom(room);
  });

  socket.on('player:answer', ({ answer } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || socket.data.role !== 'player') return ack({ ok: false, error: 'Không tìm thấy phòng.' });
    const player = room.players.get(socket.data.playerId);
    if (!player) return ack({ ok: false, error: 'Không tìm thấy người chơi.' });
    if (room.roundMode === 'bonus' && !room.bonusPlayerIds?.includes(player.id)) return ack({ ok: false, error: 'Bạn không được chọn tham gia Câu hỏi phụ.' });
    if (room.roundMode === 'obstacle' && player.obstacleBuzzUsed) return ack({ ok: false, error: 'Bạn đã bấm chuông Vượt chướng ngại vật rồi.' });
    const at = room.independentTimer;
    const now = Date.now();
    if (room.speedQuestion && at.running && now < at.startedAt) return ack({ ok: false, error: 'Lượt Tăng tốc chưa bắt đầu.' });
    const canSubmit = Boolean(at && at.running && now >= at.startedAt && now < at.deadline);
    if (!canSubmit) return ack({ ok: false, error: 'Đã hết thời gian nhận câu trả lời.' });
    if (room.speedQuestion && room.speedQuestion.readiness.get(socket.id) !== 'ready') return ack({ ok: false, error: 'Media Tăng tốc trên máy bạn chưa sẵn sàng.' });
    const text = String(answer || '').trim().slice(0, 500);
    if (!text) return ack({ ok: false, error: 'Bạn chưa nhập câu trả lời.' });
    const elapsedMs = at.duration * 1000 - (at.deadline - now);
    const submission = {
      id: crypto.randomUUID(), playerId: player.id, name: player.name, team: player.team,
      answer: text, elapsedMs, submittedAt: now
    };
    room.answers.push(submission); player.latestAnswer = { id: submission.id, answer: text, elapsedMs, submittedAt: submission.submittedAt };
    emitRoom(room);
    emitHostAnswers(room);
    ack({ ok: true, elapsedMs });
  });

  socket.on('player:focus', ({ focused } = {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || socket.data.role !== 'player' || typeof focused !== 'boolean') return;
    const player = room.players.get(socket.data.playerId);
    if (!player || player.focused === focused) return;
    player.focused = focused;
    emitRoom(room);
  });

  socket.on('player:buzz', (payload, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || socket.data.role !== 'player') return ack({ ok: false, error: 'Không tìm thấy phòng.' });
    const player = room.players.get(socket.data.playerId);
    if (!player || player.socketId !== socket.id || !player.connected) return ack({ ok: false, error: 'Không tìm thấy người chơi.' });
    const receivedAt = Date.now();
    if (typeof payload?.buzzerWindowId !== 'string') return ack({ ok: false, error: 'Hãy tải lại trang để cập nhật nút chuông.' });
    if (payload.buzzerWindowId !== room.buzzerWindowId) return ack({ ok: false, error: 'Lần mở chuông đã thay đổi. Hãy bấm lại khi chuông mở.' });
    if (room.reactionJudging && receivedAt >= room.reactionJudging.deadline) finishReactionJudging(room, room.reactionJudging);
    if (payload.buzzerWindowId !== room.buzzerWindowId) return ack({ ok: false, error: 'Lần mở chuông đã thay đổi. Hãy bấm lại khi chuông mở.' });
    const buzzerOpen = Boolean(activeBuzzerWindowId(room, receivedAt));
    if (room.roundMode === 'bonus') {
      if (!room.bonusPlayerIds?.includes(player.id)) return ack({ ok: false, error: 'Bạn không được chọn tham gia Câu hỏi phụ.' });
      if (!buzzerOpen || player.buzzedAt) return ack({ ok: false, error: 'Chuông đang khóa.' });
      if (!room.bonusStarted) {
        player.buzzedAt = receivedAt;
        room.buzzes.push({ id: crypto.randomUUID(), playerId: player.id, name: player.name, team: player.team, receivedAt, elapsedMs: 0 });
        emitRoom(room); return ack({ ok: true, premature: true });
      }
      if (room.buzzerReactionMode) return collectReactionBuzz(room, player, receivedAt, payload.reactionMs, ack);
      room.bonusRemainingMs = room.deadline - receivedAt;
      stopTimer(room); room.deadline = null; room.status = 'won'; room.winnerId = player.id;
      player.buzzedAt = receivedAt;
      room.buzzes.push({ id: crypto.randomUUID(), playerId: player.id, name: player.name, team: player.team, receivedAt, elapsedMs: 15000 - room.bonusRemainingMs });
      bonusAudio(room, false); emitRoom(room); return ack({ ok: true });
    }
    if (room.roundMode === 'obstacle') {
      if (room.obstacleSolved) return ack({ ok: false, error: 'Đã có thí sinh trả lời đúng chướng ngại vật.' });
      if (!buzzerOpen) return ack({ ok: false, error: 'Chuông Vượt chướng ngại vật chưa mở.' });
      if (player.obstacleBuzzUsed) return ack({ ok: false, error: 'Bạn đã bấm chuông Vượt chướng ngại vật rồi.' });
      if (room.buzzerReactionMode) return collectReactionBuzz(room, player, receivedAt, payload.reactionMs, ack);
      const buzz = { id: crypto.randomUUID(), playerId: player.id, name: player.name, team: player.team, receivedAt, elapsedMs: Math.max(0, receivedAt - (room.roundStartedAt || receivedAt)) };
      commitObstacleBuzz(room, player, buzz);
      emitRoom(room);
      ack({ ok: true, alwaysOpen: true, obstacle: true, elapsedMs: buzz.elapsedMs });
      return;
    }
    if (!buzzerOpen) return ack({ ok: false, error: 'Chuông hiện không mở.' });
    if (room.roundMode === 'finish' && player.id === room.finishPlayerId) return ack({ ok: false, error: 'Thí sinh đang thi Về đích không được bấm chuông.' });
    if (room.buzzerAlwaysOpen) {
      // In always-open mode, each player may buzz only once per round.
      if (player.buzzedAt) return ack({ ok: false, error: 'Bạn đã bấm chuông rồi.' });
      if (room.buzzerReactionMode) return collectReactionBuzz(room, player, receivedAt, payload.reactionMs, ack);
      player.buzzedAt = receivedAt;
      const buzz = { id: crypto.randomUUID(), playerId: player.id, name: player.name, team: player.team, receivedAt, elapsedMs: Math.max(0, receivedAt - (room.roundStartedAt || receivedAt)) };
      const isFirstBuzz = room.buzzes.length === 0;
      room.buzzes.push(buzz);
      if (isFirstBuzz) startWinnerCountdown(room);
      if (isFirstBuzz && room.openingStartArmed && room.openingQuestionRound === 'Lượt chung') room.spotlightPlayerId = player.id;
      emitRoom(room); ack({ ok: true, alwaysOpen: true, elapsedMs: buzz.elapsedMs }); return;
    }
    if (room.winnerId) return ack({ ok: false, error: 'Đã có người bấm trước.' });
    if (room.buzzerReactionMode) return collectReactionBuzz(room, player, receivedAt, payload.reactionMs, ack);
    room.winnerId = player.id; player.buzzedAt = receivedAt;
    startWinnerCountdown(room);
    if (room.openingStartArmed && room.openingQuestionRound === 'Lượt chung') room.spotlightPlayerId = player.id;
    room.status = 'won'; emitRoom(room); ack({ ok: true });
  });

  socket.on('host:start', ({ duration } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || socket.data.role !== 'host' || room.hostId !== socket.id) return ack({ ok: false, error: 'Không có quyền Host.' });
    startBuzzerRound(room, duration);
    ack({ ok: true });
  });
  socket.on('host:start:delayed', ({ duration } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || socket.data.role !== 'host' || room.hostId !== socket.id) return ack({ ok: false, error: 'Không có quyền Host.' });
    const preserveOpening = room.openingStartArmed && room.openingQuestionRound === 'Lượt chung';
    startDelayedBuzzer(room, duration, preserveOpening);
    const countdownDeadline = room.buzzerCountdownDeadline;
    ack({ ok: true, buzzerCountdownDeadline: countdownDeadline });
  });
  socket.on('host:room-lock', (payload, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    if (typeof payload?.locked !== 'boolean') return ack({ ok: false, error: 'Trạng thái khóa phòng không hợp lệ.' });
    if (room.playerJoinLocked !== payload.locked) {
      room.playerJoinLocked = payload.locked;
      emitRoom(room);
    }
    ack({ ok: true });
  });
  socket.on('host:lock', (_payload, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || socket.data.role !== 'host' || room.hostId !== socket.id) return ack({ ok: false, error: 'Không có quyền Host.' });
    // Host locks only the buzzer; answer submissions remain open until the countdown ends.
    stopBuzzerCountdown(room);
    if (!(room.openingStartArmed && room.openingQuestionRound === 'Lượt chung') && room.openingTimer) {
      clearTimeout(room.openingTimer);
      room.openingTimer = null;
    }
    if (room.status === 'playing') room.status = 'locked';
    if (room.roundMode === 'obstacle') room.buzzerWindowId = null;
    stopTimer(room); room.deadline = null;
    emitRoom(room); ack({ ok: true });
  });

  socket.on('host:question', ({ question, resetBuzzer, clearAnswers = false, obstacleRow } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || socket.data.role !== 'host' || room.hostId !== socket.id) return ack({ ok: false, error: 'Không có quyền Host.' });
    if (room.roundMode === 'obstacle' && Number.isInteger(obstacleRow) && room.obstaclePictureOpen) return ack({ ok: false, error: 'Hãy tắt Mở ảnh trước khi chọn hàng ngang.' });
    if (typeof clearAnswers !== 'boolean') return ack({ ok: false, error: 'Trạng thái xóa câu trả lời không hợp lệ.' });
    if (room.roundMode === 'bonus' && !room.bonusPlayerIds?.length) return ack({ ok: false, error: 'Hãy chọn thí sinh tham gia Câu hỏi phụ.' });
    const nextQuestion = String(question || '').trim().slice(0, 1000);
    // Obstacle buzzes belong to the entire round, across clue questions.
    if (room.roundMode === 'bonus' || (room.roundMode !== 'obstacle' && (resetBuzzer || nextQuestion !== room.question))) {
      prepareBuzzerWindow(room);
    }
    if (resetBuzzer) stopBuzzerCountdown(room);
    if (room.roundMode === 'bonus') {
      stopTimer(room); stopWinnerCountdown(room); room.deadline = null; room.status = 'playing'; room.bonusRemainingMs = 15000; room.bonusStarted = false; room.bonusArmed = true;
      room.winnerId = null; room.buzzes = [];
      for (const player of room.players.values()) player.buzzedAt = null;
      bonusAudio(room, false);
    }
    room.question = nextQuestion;
    room.answersGraded = false;
    const textOnlySpeed = room.roundMode === 'speed' && !room.speedQuestion?.media;
    if (textOnlySpeed) resetSpeedQuestion(room, room.question);
    room.obstacleSelectedRow = room.roundMode === 'obstacle' && Number.isInteger(obstacleRow) && obstacleRow >= 1 && obstacleRow <= 5 ? obstacleRow : null;
    if (room.roundMode === 'obstacle' && Number.isInteger(obstacleRow) && obstacleRow >= 1 && obstacleRow <= 5) room.obstacleRowsSelected.add(obstacleRow);
    room.openingQuestionRound = ''; room.openingQuestionIndex = null; room.openingQuestionMode = ''; room.openingEmptyQuestionNumber = null;
    if (resetBuzzer) {
      room.winnerId = null;
      room.buzzes = [];
      for (const player of room.players.values()) player.buzzedAt = null;
      if (room.status === 'won') {
        if (room.deadline && Date.now() < room.deadline) room.status = 'playing';
        else lockRoom(room);
      }
    }
    if (clearAnswers) {
      resetRoomAnswers(room);
      hideProjectorAnswers(room);
    }
    emitRoom(room);
    if (textOnlySpeed) emitActiveRoundMedia(room);
    if (clearAnswers) emitHostAnswers(room);
    if (room.roundMode === 'bonus') io.to(`${room.code}:projector`).emit('projector:bonus:presentation', { show: true });
    ack({ ok: true });
  });
  socket.on('host:finish:commit', ({ round, playerId, points, allowFortyQuestionFour } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    if (room.roundMode !== 'finish') return ack({ ok: false, error: 'Hãy chọn vòng thi Về đích trước.' });
    if (typeof allowFortyQuestionFour !== 'boolean') return ack({ ok: false, error: 'Tùy chọn gói câu hỏi Về đích không hợp lệ.' });
    if (!Number.isInteger(round) || round < 0 || round >= room.finishRounds.length) return ack({ ok: false, error: 'Hãy chọn lượt thi Về đích.' });
    if (typeof playerId !== 'string' || !room.players.has(playerId)) return ack({ ok: false, error: 'Hãy chọn thí sinh Về đích.' });
    const count = allowFortyQuestionFour ? 4 : 3;
    const allowedPoints = allowFortyQuestionFour ? [20, 30, 40] : [20, 30];
    if (!Array.isArray(points) || points.length !== count || points.some(value => !allowedPoints.includes(value))) {
      return ack({ ok: false, error: `Hãy chọn mức điểm hợp lệ cho đủ ${count} câu.` });
    }
    const bank = room.finishRounds[round];
    const queues = { 20: bank.slice(0, 3), 30: bank.slice(3, 6), 40: bank.slice(6, 7) };
    const selectedQuestions = points.map((value, index) =>
      allowFortyQuestionFour ? queues[value].shift() : queues[value][index]
    );
    if (selectedQuestions.includes(undefined)) {
      return ack({ ok: false, error: 'Mỗi gói có tối đa 3 câu 20 điểm, 3 câu 30 điểm và 1 câu 40 điểm.' });
    }
    if (selectedQuestions.some(item => !item?.question?.trim() || !item?.answer?.trim())) {
      return ack({ ok: false, error: 'Câu hỏi hoặc đáp án được chọn chưa có trong Database.' });
    }
    cancelFinishSelectionReset(room);
    room.finishQuestionSequence = selectedQuestions.map((item, index) => ({ ...item, points: points[index] }));
    room.finishQuestionRound = round;
    room.finishAllowFortyQuestionFour = Boolean(allowFortyQuestionFour);
    room.finishQuestionIndex = null;
    room.finishPlayerId = playerId;
    prepareBuzzerWindow(room);
    room.finishStealPending = false;
    room.finishStealNshv = false;
    room.question = '';
    emitRoom(room);
    io.to(room.code).emit('projector:finish:presentation', { action: 'commit' });
    io.to(room.code).emit('projector:audio', { type: 'startTurnVD' });
    ack({ ok: true, count: room.finishQuestionSequence.length });
  });
  socket.on('host:finish:navigate', ({ direction } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    if (room.roundMode !== 'finish') return ack({ ok: false, error: 'Hãy chọn vòng thi Về đích trước.' });
    if (direction !== 'next' && direction !== 'previous') return ack({ ok: false, error: 'Hướng chuyển câu không hợp lệ.' });
    if (!room.finishQuestionSequence.length) return ack({ ok: false, error: 'Hãy nhấn Chốt trước khi chuyển câu.' });
    const nextIndex = room.finishQuestionIndex === null
      ? (direction === 'next' ? 0 : -1)
      : room.finishQuestionIndex + (direction === 'next' ? 1 : -1);
    if (nextIndex < 0 || nextIndex >= room.finishQuestionSequence.length) {
      return ack({ ok: false, error: direction === 'next' ? 'Đã đến câu cuối của lượt Về đích.' : 'Đây là câu đầu tiên của lượt Về đích.' });
    }
    resetFinishBuzzer(room);
    room.finishStealPending = false;
    room.finishStealNshv = false;
    room.finishQuestionIndex = nextIndex;
    const selected = room.finishQuestionSequence[nextIndex];
    room.question = selected.question;
    io.to(room.hostId).emit('host:finish:answer', { answer: selected.answer });
    emitRoom(room);
    ack({ ok: true, answer: selected.answer, index: nextIndex });
  });
  socket.on('host:finish:end', (_payload, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    const questionPoints = room.finishQuestionSequence[room.finishQuestionIndex]?.points ?? room.finishEndingQuestionPoints ?? null;
    resetFinishBuzzer(room);
    room.question = '';
    room.finishQuestionSequence = [];
    room.finishQuestionIndex = null;
    room.finishAllowFortyQuestionFour = false;
    room.finishNshv = false;
    room.finishStealPending = false;
    room.finishStealNshv = false;
    cancelFinishSelectionReset(room);
    room.finishEndingQuestionPoints = questionPoints;
    room.finishSelectionResetTimer = setTimeout(() => {
      room.finishSelectionResetTimer = null;
      room.finishEndingQuestionPoints = null;
      room.finishQuestionRound = null;
      room.finishPlayerId = null;
      emitRoom(room);
    }, 2000);
    emitRoom(room);
    io.to(room.code).emit('projector:finish:presentation', { action: 'end' });
    io.to(room.code).emit('projector:audio', { type: 'endTurnVD' });
    ack({ ok: true });
  });
  socket.on('host:finish:nshv', (_payload, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    if (room.roundMode !== 'finish' || !room.finishPlayerId || room.finishSelectionResetTimer) return ack({ ok: false, error: 'Hãy chọn thí sinh và bắt đầu lượt Về đích trước.' });
    room.finishNshv = !room.finishNshv;
    if (room.finishNshv) io.to(room.code).emit('projector:audio', { type: 'nshv' });
    emitRoom(room); ack({ ok: true, finishNshv: room.finishNshv });
  });
  socket.on('host:finish:start', ({ playerId, allowFortyQuestionFour = false } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    if (room.roundMode !== 'finish' || typeof playerId !== 'string' || !room.players.has(playerId)) return ack({ ok: false, error: 'Hãy chọn thí sinh Về đích.' });
    if (room.finishSelectionResetTimer) room.finishQuestionRound = null;
    cancelFinishSelectionReset(room);
    room.finishPlayerId = playerId;
    room.finishAllowFortyQuestionFour = allowFortyQuestionFour === true;
    room.finishNshv = false;
    room.finishStealPending = false;
    room.finishStealNshv = false;
    resetFinishBuzzer(room);
    room.question = '';
    emitRoom(room); ack({ ok: true });
    io.to(room.code).emit('projector:audio', { type: 'startVDCombined' });
  });
  socket.on('host:finish:judge', ({ correct, buzzerPlayerId } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    if (room.roundMode !== 'finish' || !room.finishPlayerId || !Number.isInteger(room.finishQuestionIndex)) return ack({ ok: false, error: 'Hãy bắt đầu lượt Về đích và hiển thị câu hỏi trước.' });
    if (typeof correct !== 'boolean') return ack({ ok: false, error: 'Kết quả chấm không hợp lệ.' });
    const correctButton = correct && buzzerPlayerId === undefined;
    if (correctButton && Date.now() < room.finishCorrectUntil) {
      return ack({ ok: false, error: 'Vui lòng đợi 1 giây giữa hai lần bấm Đúng.' });
    }
    if (buzzerPlayerId !== undefined && (!room.finishStealPending || buzzerPlayerId !== (room.buzzerAlwaysOpen ? room.buzzes[0]?.playerId : room.winnerId))) return ack({ ok: false, error: 'Lượt bấm chuông này không còn cần chấm.' });
    if (room.finishStealPending) {
      const buzzerWinnerId = room.buzzerAlwaysOpen ? room.buzzes[0]?.playerId : room.winnerId;
      if (!buzzerWinnerId) return ack({ ok: false, error: 'Chưa có thí sinh nào bấm chuông.' });
      const player = room.players.get(buzzerWinnerId);
      const primary = room.players.get(room.finishPlayerId);
      const question = room.finishQuestionSequence[room.finishQuestionIndex];
      if (!player || !primary || !question || !Number.isInteger(question.points)) return ack({ ok: false, error: 'Không tìm thấy thí sinh hoặc điểm câu hỏi.' });
      const delta = correct ? question.points : -Math.floor(question.points / 2);
      if (correctButton) room.finishCorrectUntil = Date.now() + correctCooldownMs;
      player.score = Math.max(-9999, Math.min(9999, player.score + delta));
      if (correct && !room.finishStealNshv) primary.score = Math.max(-9999, Math.min(9999, primary.score - question.points));
      room.finishStealPending = false;
      room.finishStealNshv = false;
      room.finishNshv = false;
      room.status = 'locked';
      room.deadline = null;
      emitRoom(room);
      io.to(room.code).emit('projector:audio', { type: correct ? 'finishCorrect' : 'finishStealWrong' });
      return ack({ ok: true, delta });
    }
    const player = room.players.get(room.finishPlayerId);
    const question = room.finishQuestionSequence[room.finishQuestionIndex];
    if (!player || !question || !Number.isInteger(question.points)) return ack({ ok: false, error: 'Không tìm thấy thí sinh hoặc điểm câu hỏi.' });
    let delta = 0;
    if (correct) {
      room.finishCorrectUntil = Date.now() + correctCooldownMs;
      delta = question.points * (room.finishNshv ? 2 : 1);
    }
    else if (room.finishNshv) delta = -question.points;
    room.finishStealNshv = Boolean(room.finishNshv);
    room.finishNshv = false;
    player.score = Math.max(-9999, Math.min(9999, player.score + delta));
    if (!correct) {
      room.finishStealPending = true;
      startBuzzerRound(room, 5);
    }
    else emitRoom(room);
    io.to(room.code).emit('projector:audio', { type: correct ? 'finishCorrect' : 'finishWrong' });
    ack({ ok: true, delta, finishNshv: Boolean(room.finishNshv) });
  });
  socket.on('host:projector:question-gradient', ({ gradient } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    if (!['blue', 'purple', 'teal', 'bronze', 'pink', 'peach-blossom', 'orange', 'black'].includes(gradient)) return ack({ ok: false, error: 'Gradient không hợp lệ.' });
    room.projectorQuestionGradient = gradient;
    emitRoom(room);
    ack({ ok: true });
  });
  socket.on('host:round-mode', ({ round, speedSlot, openMedia = false, bonusPlayerIds } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    const allowedRounds = ['intro', 'opening', 'obstacle', 'speed', 'finish', 'bonus', 'summary'];
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    if (!allowedRounds.includes(round)) return ack({ ok: false, error: 'Vòng thi không hợp lệ.' });
    if (typeof openMedia !== 'boolean') return ack({ ok: false, error: 'Trạng thái media không hợp lệ.' });
    if (openMedia && round !== 'speed') return ack({ ok: false, error: 'Chỉ có thể mở media cho câu Tăng tốc.' });
    if (round === 'speed' && speedSlot !== undefined && speedSlot !== null && (!Number.isInteger(speedSlot) || speedSlot < 0 || speedSlot >= room.speedQuestions.length)) return ack({ ok: false, error: 'Câu Tăng tốc không hợp lệ.' });
    if (openMedia && !Number.isInteger(speedSlot)) return ack({ ok: false, error: 'Hãy chọn câu Tăng tốc trước khi mở media.' });
    const speedSlotData = openMedia ? room.speedQuestions[speedSlot] : null;
    if (openMedia && !speedSlotData?.media) return ack({ ok: false, error: 'Câu Tăng tốc này chưa có media.' });
    const speedPrompt = speedSlotData?.prompt.trim().slice(0, 1000) || '';
    if (openMedia && !speedPrompt) return ack({ ok: false, error: 'Câu Tăng tốc này chưa có nội dung.' });
    if (round === 'bonus' && (!Array.isArray(bonusPlayerIds) || !bonusPlayerIds.length || bonusPlayerIds.some(id => !room.players.has(id)))) {
      return ack({ ok: false, error: 'Hãy chọn ít nhất một thí sinh có trong phòng.' });
    }
    if (round === 'bonus' || room.roundMode === 'bonus') {
      stopTimer(room);
      stopBuzzerCountdown(room);
      room.deadline = null;
      room.status = 'locked';
      room.bonusRemainingMs = 15000;
      room.bonusStarted = false;
      room.bonusArmed = false;
      room.bonusPlayerIds = round === 'bonus' ? [...new Set(bonusPlayerIds)] : [];
      bonusAudio(room, false);
    }
    room.question = speedPrompt;
    room.openingQuestionRound = '';
    room.openingQuestionIndex = null;
    room.openingQuestionMode = '';
    room.openingStartArmed = false;
    room.openingLaunchAvailable = false;
    room.finishQuestionIndex = null;
    room.finishNshv = false;
    room.obstacleSelectedRow = null;
    stopOpeningTimer(room);
    if (!openMedia) hideProjectorAnswers(room);
    room.summaryPresentation = round === 'summary' ? {
      startedAt: Date.now() + 1000,
      players: [...room.players.values()].map((player, joinOrder) => ({ id: player.id, name: player.name, score: player.score, joinOrder })).sort((a, b) => a.score - b.score || a.joinOrder - b.joinOrder)
    } : null;
    room.obstacleGreenScreenQuestion = false;
    if (round === 'speed' || room.roundMode === 'speed') {
      resetSpeedQuestion(room, speedPrompt, speedSlotData?.media);
    }
    room.roundMode = round;
    if (round !== 'intro' && round !== 'finish' && room.allVidInPlayers) {
      setAllVidInPlayers(room, false);
    }
    room.obstacleSolved = false;
    prepareBuzzerWindow(room);
    room.answersGraded = false;
    room.buzzes = [];
    room.winnerId = null;
    room.obstacleBuzzOrder = [];
    stopWinnerCountdown(room);
    if (room.status === 'won') room.status = room.deadline && Date.now() < room.deadline ? 'playing' : 'locked';
    for (const player of room.players.values()) {
      player.buzzedAt = null;
      player.obstacleBuzzed = false;
      player.obstacleBuzzUsed = false;
      player.obstacleBuzzJudged = false;
      player.obstacleRetryId = null;
    }
    if (room.presentation?.intro || round === 'intro') closePresentation(room);
    if (round === 'intro') io.to(`${room.code}:projector`).emit('projector:video:stop');
    if (round !== 'intro') io.to(`${room.code}:projector`).emit('projector:intro:hide');
    if (round === 'obstacle') { room.obstacleVerdicts = {}; room.obstacleStarted = false; room.obstacleSelectedRow = null; room.obstacleRowsSelected.clear(); room.obstaclePictureOpen = false; room.obstaclePictureRevealed.clear(); room.obstaclePictureEverRevealed.clear(); room.obstacleBuzzOrder = []; room.buzzes = []; for (const player of room.players.values()) { player.buzzedAt = null; player.obstacleBuzzed = false; player.obstacleBuzzUsed = false; player.obstacleBuzzJudged = false; } }
    room.activeSpeedQuestionSlot = openMedia ? speedSlot : null;
    if (openMedia) {
      stopBuzzerCountdown(room);
      clearRoomAnswers(room);
    } else emitRoom(room);
    if (round === 'bonus') io.to(`${room.code}:projector`).emit('projector:bonus:presentation', { show: false });
    emitActiveRoundMedia(room);
    if (round === 'obstacle') {
      emitProjectorObstacleAnswers(room);
      emitMcObstacleAnswers(room);
    }
    ack({ ok: true });
  });
  socket.on('host:bonus:select', (_payload, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room) || room.roundMode !== 'bonus') return ack({ ok: false, error: 'Hãy chọn phần Câu hỏi phụ.' });
    io.to(`${room.code}:projector`).emit('projector:bonus:presentation', { show: false });
    ack({ ok: true });
  });
  socket.on('host:bonus:control', ({ action } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room) || room.roundMode !== 'bonus') return ack({ ok: false, error: 'Hãy chọn phần Câu hỏi phụ.' });
    if (action === 'start') {
      if (!room.bonusPlayerIds?.length) return ack({ ok: false, error: 'Hãy chọn thí sinh tham gia Câu hỏi phụ.' });
      if (room.bonusStarted || !room.bonusArmed || !room.question) return ack({ ok: false, error: 'Hãy mở câu hỏi trước khi bắt đầu lượt mới.' });
      stopBuzzerCountdown(room); stopWinnerCountdown(room); stopOpeningTimer(room);
      room.bonusRemainingMs = 15000; room.bonusStarted = true; room.roundStartedAt = Date.now();
      room.buzzes = []; room.winnerId = null;
      runBonusClock(room);
    } else if (['correct', 'wrong'].includes(action)) {
      if (room.status !== 'won' || !room.winnerId) return ack({ ok: false, error: 'Chưa có thí sinh bấm chuông.' });
      if (action === 'correct') {
        room.bonusStarted = true; lockRoom(room); bonusAudio(room, false);
        io.to(`${room.code}:projector`).emit('projector:audio', { type: 'correctHN' }); emitRoom(room);
      } else {
        room.buzzes = room.buzzes.filter(buzz => buzz.playerId !== room.winnerId);
        room.winnerId = null;
        if (room.bonusRemainingMs > 0) runBonusClock(room);
        else { lockRoom(room, 'timeout'); emitRoom(room); }
      }
    } else return ack({ ok: false, error: 'Lệnh không hợp lệ.' });
    ack({ ok: true });
  });
  socket.on('host:olympia-ui:toggle', (_payload, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    room.olympiaUi = !room.olympiaUi;
    emitRoom(room);
    ack({ ok: true, enabled: room.olympiaUi });
  });
  socket.on('host:overlay:all-videos', (_payload, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    setAllVidInPlayers(room, !room.allVidInPlayers);
    emitRoom(room);
    ack({ ok: true, enabled: room.allVidInPlayers });
  });
  socket.on('host:overlay:play', ({ slot } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Host access required.' });
    if (![5, 6, 7].includes(slot)) return ack({ ok: false, error: 'Invalid media slot.' });
    const media = room.introMedia[slot];
    if (!media) return ack({ ok: false, error: 'Chưa có media trong MediaDatabase.' });
    playPresentation(room, slot, false);
    ack({ ok: true });
  });
  socket.on('host:overlay:player-sound', (_payload, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Host access required.' });
    if (!room.allVidInPlayers && !room.presentation?.legacy) return ack({ ok: false, error: 'Hãy phát VidVD1 hoặc VidVD2 trước.' });
    room.playerOverlaySound = !room.playerOverlaySound;
    emitRoom(room);
    ack({ ok: true });
  });
  socket.on('host:overlay:close', (_payload, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Host access required.' });
    closePresentation(room);
    ack({ ok: true });
  });
  socket.on('projector:video:started', ({ playbackId } = {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || socket.data.role !== 'projector' || !socket.rooms.has(`${room.code}:projector`)) return;
    const presentation = room.presentation;
    if (presentation?.video && presentation.payload.playbackId === playbackId && presentation.payload.startedAt === null) {
      presentation.payload.startedAt = Date.now();
    }
  });
  socket.on('projector:video:ended', ({ playbackId } = {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || socket.data.role !== 'projector' || !socket.rooms.has(`${room.code}:projector`)) return;
    if (room.presentation?.video && room.presentation.payload.playbackId === playbackId) closePresentation(room);
  });
  socket.on('host:intro:play', ({ slot } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    if (room.roundMode !== 'intro') return ack({ ok: false, error: 'Hãy chọn phần thi Intro trước.' });
    if (!Number.isInteger(slot) || slot < 0 || slot >= room.introMedia.length) return ack({ ok: false, error: 'Ô Intro không hợp lệ.' });
    const media = room.introMedia[slot];
    if (!media) return ack({ ok: false, error: 'Chưa có media cho Intro này trong MEDIADATABASE.' });
    playPresentation(room, slot, true);
    ack({ ok: true });
  });
  socket.on('host:speed:answer-media', ({ index } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    if (room.roundMode !== 'speed' || !Number.isInteger(index) || index < 0 || index > 3) return ack({ ok: false, error: 'Hãy chọn phần thi Tăng tốc và đáp án hợp lệ.' });
    const media = room.introMedia[12 + index];
    if (!media) return ack({ ok: false, error: `Chưa có media TT${index + 1}Ans trong Database.` });
    if (!media.type.startsWith('image/')) return ack({ ok: false, error: 'Media đáp án phải là ảnh.' });
    if (!speedProjectorSockets(room)?.size) return ack({ ok: false, error: 'Chưa có máy chiếu kết nối vào phòng.' });
    const timeout = 20_000;
    const question = room.speedQuestion;
    const image = { name: media.name, type: media.type, data: media.data, expiresAt: Date.now() + timeout };
    io.to(`${room.code}:projector`).timeout(timeout).emit('projector:speed:answer-media', image, (error, responses) => {
      const displayed = responses.filter(response => response?.ok).length;
      if (!displayed) {
        const message = responses.find(response => response?.error)?.error;
        return ack({ ok: false, error: message || 'Máy chiếu chưa xác nhận hiển thị ảnh đáp án.' });
      }
      const warning = error || displayed < responses.length ? 'Một số máy chiếu chưa hiển thị được ảnh đáp án.' : null;
      if (question && question === room.speedQuestion) {
        question.answerVisible = true;
        emitRoom(room);
      }
      ack({ ok: true, warning });
    });
  });
  socket.on('host:obstacle:verdict', ({ row, verdict } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    if (!room.obstacleStarted) return ack({ ok: false, error: 'Hãy nhấn Start để bắt đầu Vượt chướng ngại vật trước.' });
    if (room.roundMode !== 'obstacle' || !Number.isInteger(row) || row < 1 || row > 5 || !['Đ', 'S'].includes(verdict)) return ack({ ok: false, error: 'Kết quả hàng ngang không hợp lệ.' });
    if (verdict === 'S') room.obstacleGreenScreenQuestion = false;
    room.obstacleVerdicts[row] = verdict;
    emitRoom(room);
    io.to(`${room.code}:projector`).emit('projector:obstacle:verdict', { row, verdict });
    ack({ ok: true });
  });
  socket.on('host:obstacle:row-selected', ({ row } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    if (!room.obstacleStarted) return ack({ ok: false, error: 'Hãy nhấn Start để bắt đầu Vượt chướng ngại vật trước.' });
    if (room.roundMode !== 'obstacle' || !Number.isInteger(row) || row < 1 || row > 5) return ack({ ok: false, error: 'Hàng ngang không hợp lệ.' });
    if (room.obstaclePictureOpen) return ack({ ok: false, error: 'Hãy tắt Mở ảnh trước khi chọn hàng ngang.' });
    room.obstacleRowsSelected.add(row);
    io.to(`${room.code}:projector`).emit('projector:obstacle:question-presentation', { action: 'show' });
    ack({ ok: true });
  });
  socket.on('host:obstacle:picture-open', (_payload, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    if (!room.obstacleStarted) return ack({ ok: false, error: 'Hãy nhấn Start để bắt đầu Vượt chướng ngại vật trước.' });
    if (room.roundMode !== 'obstacle') return ack({ ok: false, error: 'Hãy chọn phần thi Vượt chướng ngại vật trước.' });
    room.obstacleGreenScreenQuestion = false;
    room.obstaclePictureOpen = !room.obstaclePictureOpen;
    emitRoom(room);
    ack({ ok: true });
  });
  socket.on('host:obstacle:start', (_payload, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    if (room.roundMode !== 'obstacle') return ack({ ok: false, error: 'Hãy chọn phần thi Vượt chướng ngại vật trước.' });
    room.obstacleGreenScreenQuestion = false;
    if (!room.obstacleStarted || !room.buzzerWindowId || room.buzzerReactionMode !== room.reactionBuzzerEnabled) prepareBuzzerWindow(room);
    room.obstacleStarted = true;
    room.obstaclePictureOpen = false;
    emitRoom(room);
    emitMcObstacleAnswers(room);
    ack({ ok: true });
  });
  socket.on('host:obstacle:reveal', ({ tile, open, all } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    if (!room.obstacleStarted) return ack({ ok: false, error: 'Hãy nhấn Start để bắt đầu Vượt chướng ngại vật trước.' });
    if (room.roundMode !== 'obstacle') return ack({ ok: false, error: 'Hãy chọn phần thi Vượt chướng ngại vật trước.' });
    if (!room.obstaclePictureOpen) return ack({ ok: false, error: 'Hãy bật Mở ảnh trước khi mở mảnh ghép.' });
    if (all === true) {
      openAllObstacle(room);
    } else {
      const tileId = String(tile);
      if (!['1', '2', '3', '4', '5'].includes(tileId) || typeof open !== 'boolean') return ack({ ok: false, error: 'Mảnh ảnh không hợp lệ.' });
      if (open) room.obstaclePictureRevealed.add(tileId);
      else room.obstaclePictureRevealed.delete(tileId);
      if (open) room.obstaclePictureEverRevealed.add(tileId);
    }
    emitRoom(room);
    ack({ ok: true, obstaclePictureRevealed: [...room.obstaclePictureRevealed] });
  });
  socket.on('host:obstacle:bonus', ({ playerId } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    if (room.obstacleSolved) return ack({ ok: false, error: 'Đã có thí sinh trả lời đúng chướng ngại vật.' });
    const player = room.players.get(playerId);
    if (room.roundMode !== 'obstacle' || !player?.obstacleBuzzed || player.obstacleBuzzJudged) return ack({ ok: false, error: 'Không tìm thấy lượt chuông Vượt chướng ngại vật cần chấm.' });
    ack({ ok: true, points: obstacleBonus(room) });
  });
  socket.on('host:obstacle:judge', ({ playerId, correct, expectedPoints } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    if (room.obstacleSolved) return ack({ ok: false, error: 'Đã có thí sinh trả lời đúng chướng ngại vật.' });
    const player = room.players.get(playerId);
    if (room.roundMode !== 'obstacle' || typeof correct !== 'boolean' || !player?.obstacleBuzzed || player.obstacleBuzzJudged) return ack({ ok: false, error: 'Không tìm thấy lượt chuông Vượt chướng ngại vật cần chấm.' });
    const points = correct ? obstacleBonus(room) : 0;
    if (correct && expectedPoints !== points) return ack({ ok: false, error: 'Điểm thưởng đã thay đổi. Hãy xác nhận lại số điểm.' });
    player.obstacleBuzzJudged = true;
    if (correct) {
      room.obstacleSolved = true;
      cancelReactionJudging(room);
      player.score = Math.max(-9999, Math.min(9999, player.score + points));
      openAllObstacle(room);
      room.obstacleBuzzOrder = [];
    } else {
      player.obstacleBuzzed = false;
      player.buzzedAt = null;
      player.obstacleRetryId = crypto.randomUUID();
      room.buzzes = room.buzzes.filter(buzz => buzz.playerId !== player.id);
      room.obstacleBuzzOrder = room.obstacleBuzzOrder.filter(buzz => buzz.playerId !== player.id);
    }
    emitRoom(room);
    io.to(room.code).emit('projector:audio', { type: correct ? 'correctCNV' : 'wrongHN' });
    ack({ ok: true, points });
  });
  socket.on('host:obstacle:continue', ({ playerId, retryId } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    if (room.roundMode !== 'obstacle' || !activeBuzzerWindowId(room)) {
      return ack({ ok: false, error: 'Chuông Vượt chướng ngại vật đang khóa.' });
    }
    const player = room.players.get(playerId);
    if (!player?.obstacleRetryId || player.obstacleRetryId !== retryId) {
      return ack({ ok: false, error: 'Thí sinh không có lượt chấm sai đang chờ cho thi tiếp.' });
    }
    player.obstacleBuzzUsed = false;
    player.obstacleBuzzJudged = false;
    player.obstacleRetryId = null;
    emitRoom(room);
    ack({ ok: true });
  });
  socket.on('host:speed:start', ({ id, seconds } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    const question = speedQuestionState(room);
    if (!question || question.id !== id || !room.question) return ack({ ok: false, error: 'Hãy mở câu hỏi Tăng tốc trước.' });
    if (!question.ready) return ack({ ok: false, error: 'Hãy chờ tất cả thiết bị báo sẵn sàng.' });
    const timer = room.independentTimer;
    if (timer.running) return ack({ ok: false, error: 'Đồng hồ Tăng tốc đã bắt đầu.' });
    if (seconds !== undefined) {
      if (![20, 30, 40].includes(seconds)) return ack({ ok: false, error: 'Hãy chọn 20s, 30s hoặc 40s.' });
      timer.duration = seconds;
      timer.remainingMs = seconds * 1000;
    } else if (!timer.startedAt || timer.remainingMs <= 0) {
      return ack({ ok: false, error: 'Hãy chọn 20s, 30s hoặc 40s để bắt đầu câu hỏi.' });
    }
    startIndependentTimer(room, Date.now() + 1200);
    emitRoom(room);
    ack({ ok: true });
  });
  socket.on('host:opening:start', ({ round, mode, duration } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    if (room.roundMode !== 'opening' || !room.openingLaunchAvailable) return ack({ ok: false, error: 'Hãy nhấn START trước khi bắt đầu lượt Khởi động.' });
    const selectedRound = String(round || '').trim();
    const questions = room.questions.filter(question => question.round === selectedRound).sort((a, b) => (a.sourceRow || 0) - (b.sourceRow || 0));
    if (!questions.length) return ack({ ok: false, error: 'Lượt thi chưa có câu hỏi trong Database.' });
    if (mode !== 'standard' && mode !== 'o27') return ack({ ok: false, error: 'Chế độ Khởi động không hợp lệ.' });
    const roundStartRows = { 'Thí sinh 1': 4, 'Thí sinh 2': 26, 'Thí sinh 3': 48, 'Thí sinh 4': 70, 'Lượt chung': 92 };
    const startRow = roundStartRows[selectedRound];
    if (!startRow) return ack({ ok: false, error: 'Lượt thi không hợp lệ.' });
    room.openingLaunchAvailable = false;
    cancelOpeningSelectionReset(room);
    const questionBySourceRow = new Map(questions.filter(question => Number.isInteger(question.sourceRow)).map(question => [question.sourceRow, question]));
    const firstMissing = Array.from({ length: 20 }, (_, index) => index + 1).find(number => {
      const question = questionBySourceRow.get(startRow + number - 1);
      return !question || !String(question.prompt || '').trim();
    });
    const emptyQuestionNumber = firstMissing || 21;
    stopBuzzerCountdown(room);
    stopTimer(room);
    stopWinnerCountdown(room);
    stopOpeningTimer(room);
    room.roundStartedAt = Date.now();
    room.winnerId = null;
    room.buzzes = [];
    if (room.openingStartArmed && selectedRound === 'Lượt chung') room.spotlightPlayerId = null;
    for (const player of room.players.values()) player.buzzedAt = null;
    room.openingQuestionRound = selectedRound;
    room.openingQuestionIndex = 0;
    room.openingQuestionMode = mode;
    room.openingEmptyQuestionNumber = emptyQuestionNumber;
    room.openingStartArmed = room.openingStartArmed && selectedRound === 'Lượt chung';
    room.question = questions[0].prompt;
    room.status = 'locked';
    room.deadline = null;
    if (mode === 'standard') {
      const deadline = Date.now() + 60000;
      room.openingDeadline = deadline;
      room.openingTimerKind = 'round';
      room.openingQuestionTimer = { duration: 60, deadline };
      room.openingTimer = setTimeout(() => {
        if (room.openingDeadline === deadline && room.openingQuestionRound === selectedRound) {
          room.openingDeadline = null;
          room.openingTimer = null;
          room.openingTimerKind = null;
          if (room.status === 'playing' || room.status === 'won') {
            if (room.reactionJudging) room.deadline = Math.min(room.deadline || Date.now(), Date.now());
            else lockRoom(room);
          }
          stopBuzzerCountdown(room);
          emitRoom(room);
        }
      }, 60000);
    } else {
      room.openingDeadline = null;
      room.openingTimer = null;
      room.openingTimerKind = null;
    }
    if (room.openingStartArmed && selectedRound === 'Lượt chung') startDelayedBuzzer(room, duration, true);
    else emitRoom(room);
    ack({ ok: true, answer: questions[0].answer, emptyQuestionNumber });
  });
  socket.on('host:opening:timer', (_payload, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    stopOpeningTimer(room);
    const deadline = Date.now() + 5000;
    room.openingDeadline = deadline;
    room.openingTimerKind = 'standalone';
    room.openingTimer = setTimeout(() => {
      if (room.openingDeadline !== deadline || room.openingTimerKind !== 'standalone') return;
      room.openingDeadline = null;
      room.openingTimer = null;
      room.openingTimerKind = null;
      emitRoom(room);
    }, 6000);
    emitRoom(room);
    ack({ ok: true, openingDeadline: deadline });
  });
  socket.on('host:opening:navigate', ({ round, direction, duration } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    if (direction !== 'next' && direction !== 'previous') return ack({ ok: false, error: 'Hướng chuyển câu không hợp lệ.' });
    const selectedRound = String(round || '').trim();
    if (!selectedRound || selectedRound !== room.openingQuestionRound || !Number.isInteger(room.openingQuestionIndex)) {
      return ack({ ok: false, error: 'Hãy bắt đầu lượt thi bằng nút 60s KĐ trước.' });
    }
    const questions = room.questions.filter(question => question.round === selectedRound).sort((a, b) => (a.sourceRow || 0) - (b.sourceRow || 0));
    const nextIndex = room.openingQuestionIndex + (direction === 'next' ? 1 : -1);
    if (nextIndex < 0 || nextIndex >= questions.length) return ack({ ok: false, error: direction === 'next' ? 'Đã đến câu cuối của lượt thi.' : 'Đây là câu đầu tiên của lượt thi.' });
    room.openingQuestionIndex = nextIndex;
    room.question = questions[nextIndex].prompt;
    if (room.openingStartArmed && selectedRound === 'Lượt chung') startDelayedBuzzer(room, duration, true);
    else emitRoom(room);
    ack({ ok: true, answer: questions[nextIndex].answer });
  });
  socket.on('host:opening:judge', ({ playerId, result, points, preventNegativeScore } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    if (result !== 'correct' && result !== 'wrong') return ack({ ok: false, error: 'Kết quả chấm không hợp lệ.' });
    const player = typeof playerId === 'string' ? room.players.get(playerId) : null;
    if (!player) return ack({ ok: false, error: 'Không tìm thấy thí sinh được chọn.' });
    const commonRound = room.openingStartArmed && room.openingQuestionRound === 'Lượt chung';
    if (commonRound && room.reactionJudging) return ack({ ok: false, error: 'Đang xét kết quả bấm chuông.' });
    let pointsDeducted = 0;
    if (result === 'correct') {
      if (commonRound && points !== 10) return ack({ ok: false, error: 'Lượt chung chỉ cộng 10 điểm khi trả lời đúng.' });
      if (points !== 10 && points !== 30) return ack({ ok: false, error: 'Số điểm cộng không hợp lệ.' });
      if (Date.now() < room.openingCorrectUntil) {
        return ack({ ok: false, error: 'Vui lòng đợi 1 giây giữa hai lần bấm Đúng.' });
      }
      room.openingCorrectUntil = Date.now() + correctCooldownMs;
      player.score = Math.max(-9999, Math.min(9999, player.score + points));
      emitRoom(room);
    } else if (commonRound) {
      if (points !== undefined) return ack({ ok: false, error: 'Điểm trừ cho câu trả lời sai không hợp lệ.' });
      const minimumScore = preventNegativeScore === true ? Math.min(0, player.score) : -9999;
      const nextScore = Math.max(minimumScore, player.score - 5);
      pointsDeducted = player.score - nextScore;
      player.score = nextScore;
      emitRoom(room);
    } else if (points !== undefined) {
      return ack({ ok: false, error: 'Câu trả lời sai không thay đổi điểm.' });
    }
    io.to(room.code).emit('projector:audio', { type: result === 'correct' ? 'correctKD' : result });
    ack({ ok: true, pointsDeducted });
  });
  socket.on('host:intro:mc-name:set', ({ name } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    const introMcName = typeof name === 'string' && name.trim().length <= 24 ? clean(name, 24).trim() : '';
    if (!introMcName) return ack({ ok: false, error: 'Tên MC phải có từ 1 đến 24 ký tự.' });
    room.introMcName = introMcName;
    ack({ ok: true, introMcName });
  });
  socket.on('host:intro:credits:set', ({ credits } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    const { title, entries, production, copyright } = credits || {};
    const valid = (value, max, min = 1) => typeof value === 'string' && value.trim().length >= min && value.trim().length <= max;
    if (!valid(title, 60) || !valid(production, 48) || !valid(copyright, 120) ||
        !Array.isArray(entries) || entries.length > introCreditSlots ||
        entries.some(entry => !valid(entry?.role, 64, 0) || !valid(entry?.name, 600, 0))) {
      return ack({ ok: false, error: 'Hãy điền tiêu đề, thông tin sản xuất và bản quyền trong giới hạn của từng ô.' });
    }
    room.introCredits = {
      title: title.trim(),
      entries: entries.map(entry => ({ role: entry.role.trim(), name: entry.name.trim() })),
      production: production.trim(),
      copyright: copyright.trim(),
    };
    ack({ ok: true, introCredits: editableIntroCredits(room.introCredits) });
  });
  socket.on('host:opening:audio', ({ type, clickedAt } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    if (!['start', 'end', 'opening', 'blank', 'vcnv15', 'tt20', 'tt30', 'tt40', 'speedQuestionOpen', 'showAnswerVCNV', 'showAnswerTT', 'correctHN', 'wrongHN', 'pickHNCombined', 'openHN', 'openAll', 'openPiece', 'roundStartKD', 'roundStartVCNV', 'roundStartTT', 'roundStartVD', 'win', 'clap', 'cang1', 'cang2', 'cang3', 'correctDP', 'wrongDP', 'introMC', 'introContestants', 'introCV1', 'introCV2', 'introCV3', 'introCV4', 'introAward', 'introDLDN', 'introEndShow', 'introRank2', 'introRank3', 'introRank4', 'introLmao', 'stopAllSFX'].includes(type)) return ack({ ok: false, error: 'Lệnh âm thanh không hợp lệ.' });
    if (['start', 'end'].includes(type) && (room.roundMode !== 'opening' || !room.spotlightRound || !room.questions.some(question => question.round === room.spotlightRound))) {
      return ack({ ok: false, error: 'Hãy chọn lượt thi Khởi động trước.' });
    }
    if (type === 'start') {
      cancelOpeningSelectionReset(room);
      room.openingStartArmed = room.spotlightRound === 'Lượt chung';
      room.openingLaunchAvailable = room.roundMode === 'opening';
      room.question = '';
      emitRoom(room);
    }
    if (type === 'end') {
      stopBuzzerCountdown(room);
      stopWinnerCountdown(room);
      stopTimer(room);
      stopOpeningTimer(room);
      room.status = 'locked';
      room.deadline = null;
      room.question = '';
      room.winnerId = null;
      room.buzzes = [];
      room.roundStartedAt = null;
      for (const player of room.players.values()) player.buzzedAt = null;
      room.openingStartArmed = false;
      room.openingLaunchAvailable = false;
      room.openingQuestionRound = '';
      room.openingQuestionIndex = null;
      room.openingQuestionMode = '';
      room.openingEmptyQuestionNumber = null;
      cancelOpeningSelectionReset(room);
      room.openingSelectionResetTimer = setTimeout(() => {
        room.openingSelectionResetTimer = null;
        room.spotlightRound = '';
        room.spotlightPlayerId = null;
        emitRoom(room);
      }, 2000);
      emitRoom(room);
    }
    io.to(room.code).emit('projector:audio', { type });
    const showCredits = type === 'introDLDN' || type === 'introEndShow';
    if (room.roundMode === 'intro' && (type === 'introMC' || showCredits)) {
      const serverTime = Date.now();
      const delay = showCredits ? 3000 : 7000;
      const cueTime = Number.isFinite(clickedAt) && serverTime - clickedAt <= delay
        ? Math.min(clickedAt, serverTime)
        : serverTime;
      const showAt = cueTime + delay;
      if (showCredits) {
        const credits = room.introCredits ?? defaultIntroCredits;
        const entries = credits.entries.filter(entry => entry.role);
        io.to(`${room.code}:projector`).emit('projector:intro:credits', { showAt, serverTime, credits: { ...credits, entries } });
      } else {
        io.to(`${room.code}:projector`).emit('projector:intro:mc-name', { hostName: room.introMcName ?? room.hostName, showAt, serverTime });
      }
    }
    ack({ ok: true });
  });
  socket.on('host:projector:volume', ({ volume } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    if (typeof volume !== 'number' || !Number.isFinite(volume) || volume < 0 || volume > 1) return ack({ ok: false, error: 'Mức âm lượng không hợp lệ.' });
    room.projectorVolume = volume;
    io.to(room.code).emit('projector:volume', { volume });
    ack({ ok: true });
  });
  socket.on('host:spotlight', ({ round, playerId } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    const selectedRound = String(round || '').trim();
    const allowedRounds = ['Thí sinh 1', 'Thí sinh 2', 'Thí sinh 3', 'Thí sinh 4', 'Lượt chung'];
    if (selectedRound && (!allowedRounds.includes(selectedRound) || !room.questions.some(question => question.round === selectedRound))) {
      return ack({ ok: false, error: 'Lượt thi không có trong Database Khởi động của phòng.' });
    }
    const selectedPlayerId = playerId ? String(playerId) : '';
    if (selectedPlayerId && !room.players.has(selectedPlayerId)) return ack({ ok: false, error: 'Không tìm thấy thí sinh được chọn.' });
    cancelOpeningSelectionReset(room);
    if (room.spotlightRound !== selectedRound) room.openingLaunchAvailable = false;
    room.spotlightRound = selectedRound;
    room.spotlightPlayerId = selectedPlayerId || null;
    if (selectedRound !== 'Lượt chung') room.openingStartArmed = false;
    emitRoom(room);
    ack({ ok: true });
  });
  socket.on('host:reset', (_payload, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || socket.data.role !== 'host' || room.hostId !== socket.id) return ack({ ok: false, error: 'Không có quyền Host.' });
    room.openingLaunchAvailable = false;
    stopBuzzerCountdown(room); stopWinnerCountdown(room); stopTimer(room); stopOpeningTimer(room); stopIndependentTimer(room, false); room.independentTimer.remainingMs = room.independentTimer.duration * 1000; room.independentTimer.startedAt = null; room.independentTimer.startedAt = null; room.status = 'waiting'; room.deadline = null; room.openingQuestionRound = ''; room.openingQuestionIndex = null; room.openingQuestionMode = ''; room.openingStartArmed = false; room.openingEmptyQuestionNumber = null; room.winnerId = null; room.roundStartedAt = null; room.buzzes = [];
    prepareBuzzerWindow(room);
    cancelPlayerAnswerReveal(room);
    resetRoomAnswers(room);
    for (const player of room.players.values()) player.buzzedAt = null;
    emitRoom(room); emitHostAnswers(room); ack({ ok: true });
  });
  function isHost(room) { return room && socket.data.role === 'host' && room.hostId === socket.id; }
  function isDatabaseHost(room) {
    if (isHost(room)) return true;
    if (!room || socket.data.role !== 'database' || socket.data.roomCode !== room.code || typeof socket.data.databaseToken !== 'string' || !room.databaseAccessToken) return false;
    const token = socket.data.databaseToken;
    return /^[a-f0-9]{64}$/i.test(token) && crypto.timingSafeEqual(Buffer.from(token, 'hex'), Buffer.from(room.databaseAccessToken, 'hex'));
  }
  socket.on('host:buzzer-mode', ({ alwaysOpen } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    const enabled = Boolean(alwaysOpen);
    if (room.buzzerAlwaysOpen !== enabled) {
      if (room.roundMode !== 'obstacle') prepareBuzzerWindow(room);
      else cancelReactionJudging(room);
      stopWinnerCountdown(room);
      room.buzzes = [];
      if (room.buzzerReactionMode) room.winnerId = null;
      for (const player of room.players.values()) player.buzzedAt = null;
    }
    room.buzzerAlwaysOpen = enabled;
    emitRoom(room); ack({ ok: true });
  });
  socket.on('host:reaction-buzzer-mode', ({ enabled } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    if (typeof enabled !== 'boolean') return ack({ ok: false, error: 'Chế độ phản xạ không hợp lệ.' });
    room.reactionBuzzerEnabled = enabled;
    emitRoom(room);
    ack({ ok: true, enabled });
  });
  socket.on('host:independent:set', ({ duration } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    if (room.roundMode === 'speed') return ack({ ok: false, error: 'Hãy chọn thời lượng trên nút Tăng tốc.' });
    const seconds = Math.max(1, Math.min(3600, Number(duration) || 60));
    stopIndependentTimer(room, false);
    room.independentTimer.duration = seconds; room.independentTimer.remainingMs = seconds * 1000; room.independentTimer.startedAt = null;
    emitRoom(room); ack({ ok: true });
  });
  socket.on('host:independent:start', (_payload, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    if (room.roundMode === 'speed') return ack({ ok: false, error: 'Hãy bắt đầu Tăng tốc sau khi các thiết bị sẵn sàng.' });
    const t = room.independentTimer;
    if (!t.running) {
      startIndependentTimer(room);
      if (room.roundMode === 'obstacle' && t.duration === 15) { room.obstacleGreenScreenQuestion = true; clearRoomAnswers(room); }
      else emitRoom(room);
    }
    ack({ ok: true });
  });
  socket.on('host:independent:pause', (_payload, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    cancelPendingSpeedStart(room);
    stopIndependentTimer(room); emitRoom(room); ack({ ok: true });
  });
  socket.on('host:independent:reset', (_payload, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    stopIndependentTimer(room, false); room.independentTimer.remainingMs = room.independentTimer.duration * 1000; room.independentTimer.startedAt = null;
    clearRoomAnswers(room); ack({ ok: true });
  });
  socket.on('host:finish:timer', ({ seconds } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    if (room.roundMode !== 'finish' || ![15, 20, 30].includes(seconds)) return ack({ ok: false, error: 'Thời lượng đồng hồ Về đích không hợp lệ.' });
    stopOpeningTimer(room);
    const deadline = Date.now() + seconds * 1000;
    room.openingDeadline = deadline;
    room.openingTimerKind = 'finish';
    room.finishQuestionTimer = { duration: seconds, deadline };
    room.openingTimer = setTimeout(() => {
      if (room.openingDeadline !== deadline || room.openingTimerKind !== 'finish') return;
      room.openingDeadline = null;
      room.openingTimer = null;
      room.openingTimerKind = null;
      emitRoom(room);
    }, seconds * 1000);
    emitRoom(room);
    io.to(room.code).emit('projector:audio', { type: `vd${seconds}` });
    ack({ ok: true });
  });
  socket.on('host:answer:reveal', (_payload, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    if (room.roundMode === 'obstacle') room.obstacleGreenScreenQuestion = false;
    const answers = [...room.players.values()]
      .filter(player => player.latestAnswer && (room.roundMode !== 'bonus' || room.bonusPlayerIds?.includes(player.id)))
      .map(player => ({
        id: player.latestAnswer.id,
        name: player.name,
        team: player.team,
        answer: player.latestAnswer.answer,
        elapsedMs: player.latestAnswer.elapsedMs,
        submittedAt: player.latestAnswer.submittedAt,
        gradedCorrect: typeof player.latestAnswer.gradedCorrect === 'boolean' ? player.latestAnswer.gradedCorrect : null
      }))
      .sort((a, b) => a.elapsedMs - b.elapsedMs || a.submittedAt - b.submittedAt);
    room.projectorAnswersVisible = true;
    emitRoom(room);
    io.to(`${room.code}:projector`).emit('player:answer:reveal', { answers });
    cancelPlayerAnswerReveal(room);
    room.playerAnswerRevealTimer = setTimeout(() => {
      room.playerAnswerRevealTimer = null;
      const playerSockets = [...room.players.values()].filter(player => player.connected).map(player => player.socketId);
      if (playerSockets.length) io.to(playerSockets).emit('player:answer:reveal', { answers });
    }, 1500);
    ack({ ok: true, count: answers.length });
  });
  socket.on('host:answers:grade', ({ correctAnswerIds } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    if (!['obstacle', 'speed'].includes(room.roundMode)) return ack({ ok: false, error: 'Chấm đáp án hiện chỉ hỗ trợ Vượt chướng ngại vật và Tăng tốc.' });
    if (!Array.isArray(correctAnswerIds) || correctAnswerIds.length > room.players.size || correctAnswerIds.some(id => typeof id !== 'string')) return ack({ ok: false, error: 'Danh sách đáp án được chọn không hợp lệ.' });
    const correctIds = new Set(correctAnswerIds);
    const latestByPlayer = new Map();
    for (const submission of room.answers) {
      const old = latestByPlayer.get(submission.playerId);
      if (!old || submission.submittedAt >= old.submittedAt) latestByPlayer.set(submission.playerId, submission);
    }
    const latestIds = new Set([...latestByPlayer.values()].map(answer => answer.id));
    if ([...correctIds].some(id => !latestIds.has(id))) return ack({ ok: false, error: 'Một số đáp án đã thay đổi. Hãy chọn lại đáp án mới nhất.' });
    const ungraded = [...latestByPlayer.values()].filter(answer => typeof answer.gradedCorrect !== 'boolean');
    if (!ungraded.length && (latestByPlayer.size || room.answersGraded)) return ack({ ok: false, error: 'Các đáp án đã được chấm.' });
    const ungradedCorrect = ungraded.filter(answer => correctIds.has(answer.id))
      .sort((a, b) => a.elapsedMs - b.elapsedMs || a.submittedAt - b.submittedAt);
    const speedPoints = [40, 30, 20];
    const grades = [];
    for (const answer of ungraded) {
      const correct = correctIds.has(answer.id);
      const rank = ungradedCorrect.findIndex(item => item.id === answer.id);
      const pointsAwarded = correct ? (room.roundMode === 'obstacle' ? 10 : speedPoints[rank] || 10) : 0;
      answer.gradedCorrect = correct;
      answer.pointsAwarded = pointsAwarded;
      const player = room.players.get(answer.playerId);
      if (player) {
        player.latestAnswer = { ...player.latestAnswer, gradedCorrect: correct, pointsAwarded };
        player.score = Math.max(-9999, Math.min(9999, player.score + pointsAwarded));
      }
      grades.push({ answerId: answer.id, correct, pointsAwarded });
    }
    room.answersGraded = true;
    emitRoom(room);
    if (grades.length) emitHostAnswers(room);
    io.to(room.code).emit('answers:graded', { grades });
    let obstacleVerdict = null;
    const obstacleRow = room.obstacleSelectedRow;
    if (room.roundMode === 'obstacle' && Number.isInteger(obstacleRow) && obstacleRow >= 1 && obstacleRow <= 4) {
      obstacleVerdict = correctIds.size > 0 ? 'Đ' : 'S';
      room.obstacleVerdicts[obstacleRow] = obstacleVerdict;
      emitRoom(room);
      io.to(`${room.code}:projector`).emit('projector:obstacle:verdict', { row: obstacleRow, verdict: obstacleVerdict });
    }
    ack({ ok: true, grades, correctCount: grades.filter(grade => grade.correct).length, obstacleRow: obstacleVerdict ? obstacleRow : null, obstacleVerdict });
  });
  socket.on('host:answer:hide', (_payload, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    hideProjectorAnswers(room);
    emitRoom(room);
    ack({ ok: true });
  });
  socket.on('host:database:get', (_payload, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isDatabaseHost(room)) return ack({ ok: false, error: 'Không có quyền truy cập Database.' });
    const obstacleCourse = { ...room.obstacleCourse, media: room.obstacleCourse.media ? { name: room.obstacleCourse.media.name, type: room.obstacleCourse.media.type, size: room.obstacleCourse.media.size } : null };
    ack({ ok: true, questions: room.questions, introMedia: room.introMedia.map(media => media ? introMediaMetadata(media) : null), speedQuestions: room.speedQuestions.map(slot => ({ prompt: slot.prompt, answer: slot.answer, media: slot.media ? { name: slot.media.name, type: slot.media.type, size: slot.media.size } : null })), obstacleCourse, finishRounds: room.finishRounds });
  });
  socket.on('host:database:intro-media:set', ({ slot, name, type, data } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isDatabaseHost(room)) return ack({ ok: false, error: 'Không có quyền truy cập Database.' });
    if (!Number.isInteger(slot) || slot < 0 || slot >= room.introMedia.length) return ack({ ok: false, error: 'Ô Intro không hợp lệ.' });
    const maxMegabytes = slot === 4 || slot === 7 ? 20 : 10;
    if (!Buffer.isBuffer(data) || data.length === 0 || data.length > maxMegabytes * 1024 * 1024) return ack({ ok: false, error: `File media phải có dung lượng tối đa ${maxMegabytes} MB.` });
    if (typeof type !== 'string' || !/^(image|video)\/[a-z0-9.+-]+$/i.test(type)) return ack({ ok: false, error: 'Chỉ hỗ trợ file ảnh hoặc video.' });
    if (typeof name !== 'string' || !name.trim() || name.length > 255) return ack({ ok: false, error: 'Tên file media không hợp lệ.' });
    const safeName = name.trim().replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 255);
    room.introMedia[slot] = { name: safeName, type, size: data.length, data };
    ack({ ok: true, media: { name: safeName, type, size: data.length } });
  });
  socket.on('host:database:intro-media:youtube', ({ slot, url } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isDatabaseHost(room)) return ack({ ok: false, error: 'Không có quyền truy cập Database.' });
    if (!Number.isInteger(slot) || slot < 0 || slot >= 12) return ack({ ok: false, error: 'Ô media không hỗ trợ link YouTube.' });
    const youtubeId = youtubeVideoId(url);
    if (!youtubeId) return ack({ ok: false, error: 'Link video YouTube không hợp lệ.' });
    const media = { name: 'YouTube', youtubeId };
    room.introMedia[slot] = media;
    ack({ ok: true, media });
  });
  socket.on('host:database:intro-media:get', ({ slot } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isDatabaseHost(room)) return ack({ ok: false, error: 'Không có quyền truy cập Database.' });
    if (!Number.isInteger(slot) || slot < 0 || slot >= room.introMedia.length) return ack({ ok: false, error: 'Ô Intro không hợp lệ.' });
    const media = room.introMedia[slot];
    if (!media) return ack({ ok: false, error: 'Ô Intro chưa có media.' });
    ack({ ok: true, media });
  });
  socket.on('host:database:intro-media:delete', ({ slot } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isDatabaseHost(room)) return ack({ ok: false, error: 'Không có quyền truy cập Database.' });
    if (!Number.isInteger(slot) || slot < 0 || slot >= room.introMedia.length) return ack({ ok: false, error: 'Ô Intro không hợp lệ.' });
    room.introMedia[slot] = null;
    ack({ ok: true });
  });
  socket.on('host:database:obstacle-media:set', ({ name, type, data } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isDatabaseHost(room)) return ack({ ok: false, error: 'Không có quyền truy cập Database.' });
    if (!Buffer.isBuffer(data) || data.length === 0 || data.length > 10 * 1024 * 1024) return ack({ ok: false, error: 'File media phải có dung lượng tối đa 10 MB.' });
    if (typeof type !== 'string' || !/^(image|video)\/[a-z0-9.+-]+$/i.test(type)) return ack({ ok: false, error: 'Chỉ hỗ trợ file ảnh hoặc video.' });
    if (typeof name !== 'string' || !name.trim() || name.length > 255) return ack({ ok: false, error: 'Tên file media không hợp lệ.' });
    const safeName = name.trim().replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 255);
    room.obstacleCourse.media = { name: safeName, type, size: data.length, data };
    if (room.roundMode === 'obstacle') emitActiveRoundMedia(room);
    ack({ ok: true, media: { name: safeName, type, size: data.length } });
  });
  socket.on('host:database:obstacle-media:get', (_payload, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isDatabaseHost(room)) return ack({ ok: false, error: 'Không có quyền truy cập Database.' });
    const media = room.obstacleCourse.media;
    if (!media) return ack({ ok: false, error: 'VCNV chưa có media.' });
    ack({ ok: true, media: { name: media.name, type: media.type, size: media.size, data: media.data } });
  });
  socket.on('host:database:obstacle-media:delete', (_payload, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isDatabaseHost(room)) return ack({ ok: false, error: 'Không có quyền truy cập Database.' });
    room.obstacleCourse.media = null;
    if (room.roundMode === 'obstacle') emitActiveRoundMedia(room);
    ack({ ok: true });
  });
  socket.on('host:database:finish-round:update', ({ round, index, question, answer } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isDatabaseHost(room)) return ack({ ok: false, error: 'Không có quyền truy cập Database.' });
    if (!Number.isInteger(round) || round < 0 || round >= 4 || !Number.isInteger(index) || index < 0 || index >= 7 ||
      typeof question !== 'string' || question.length > 5000 || typeof answer !== 'string' || answer.length > 5000) return ack({ ok: false, error: 'Dữ liệu câu hỏi Về đích không hợp lệ.' });
    room.finishRounds[round][index] = { question, answer };
    ack({ ok: true, finishRounds: room.finishRounds });
  });
  socket.on('host:database:obstacle-course:update', ({ row, answer, answerCells, question, keyword, keywordQuestion, fullAnswer } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isDatabaseHost(room)) return ack({ ok: false, error: 'Không có quyền truy cập Database.' });
    if (row !== undefined) {
      if (!Number.isInteger(row) || row < 0 || row >= room.obstacleCourse.rows.length || (answer === undefined && answerCells === undefined && question === undefined) || (answer !== undefined && (typeof answer !== 'string' || answer.length > 64)) || (question !== undefined && (typeof question !== 'string' || question.length > 5000))) return ack({ ok: false, error: 'Dữ liệu hàng ngang không hợp lệ.' });
      if (answerCells !== undefined) {
        if (!Array.isArray(answerCells) || answerCells.length !== 15 || answerCells.some(cell => typeof cell !== 'string' || cell.length > 8)) return ack({ ok: false, error: 'Dữ liệu hàng ngang không hợp lệ.' });
        room.obstacleCourse.rows[row].answerCells = answerCells;
        room.obstacleCourse.rows[row].answer = answerCells.join('');
      } else if (answer !== undefined) {
        room.obstacleCourse.rows[row].answer = answer;
        room.obstacleCourse.rows[row].answerCells = obstacleAnswerCells(answer);
      }
      if (question !== undefined) room.obstacleCourse.rows[row].question = question;
    } else {
      if ((keyword === undefined && keywordQuestion === undefined && fullAnswer === undefined) || (keyword !== undefined && (typeof keyword !== 'string' || keyword.length > 5000)) || (keywordQuestion !== undefined && (typeof keywordQuestion !== 'string' || keywordQuestion.length > 5000)) || (fullAnswer !== undefined && (typeof fullAnswer !== 'string' || fullAnswer.length > 5000))) return ack({ ok: false, error: 'Đáp án chướng ngại vật không hợp lệ.' });
      if (keyword !== undefined) room.obstacleCourse.keyword = keyword;
      if (keywordQuestion !== undefined) room.obstacleCourse.keywordQuestion = keywordQuestion;
      if (fullAnswer !== undefined) room.obstacleCourse.fullAnswer = fullAnswer;
    }
    const obstacleCourse = {
      ...room.obstacleCourse,
      media: room.obstacleCourse.media ? { name: room.obstacleCourse.media.name, type: room.obstacleCourse.media.type, size: room.obstacleCourse.media.size } : null
    };
    if (room.roundMode === 'obstacle') emitProjectorObstacleAnswers(room);
    emitMcObstacleAnswers(room);
    ack({ ok: true, obstacleCourse });
  });
  socket.on('host:database:speed-question:update', ({ slot, prompt, answer } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isDatabaseHost(room)) return ack({ ok: false, error: 'Không có quyền truy cập Database.' });
    if (!Number.isInteger(slot) || slot < 0 || slot >= room.speedQuestions.length || (prompt === undefined && answer === undefined) || (prompt !== undefined && (typeof prompt !== 'string' || prompt.length > 5000)) || (answer !== undefined && (typeof answer !== 'string' || answer.length > 5000))) return ack({ ok: false, error: 'Câu hỏi hoặc đáp án Tăng tốc không hợp lệ.' });
    if (prompt !== undefined) room.speedQuestions[slot].prompt = prompt;
    if (answer !== undefined) room.speedQuestions[slot].answer = answer;
    emitHostSpeedQuestions(room);
    ack({ ok: true });
  });
  socket.on('host:database:speed-media:set', ({ slot, name, type, data } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isDatabaseHost(room)) return ack({ ok: false, error: 'Không có quyền truy cập Database.' });
    if (!Number.isInteger(slot) || slot < 0 || slot >= room.speedQuestions.length) return ack({ ok: false, error: 'Ô Tăng tốc không hợp lệ.' });
    if (!Buffer.isBuffer(data) || data.length === 0 || data.length > 10 * 1024 * 1024) return ack({ ok: false, error: 'File media phải có dung lượng tối đa 10 MB.' });
    if (typeof type !== 'string' || !/^(image|video)\/[a-z0-9.+-]+$/i.test(type)) return ack({ ok: false, error: 'Chỉ hỗ trợ file ảnh hoặc video.' });
    if (typeof name !== 'string' || !name.trim() || name.length > 255) return ack({ ok: false, error: 'Tên file media không hợp lệ.' });
    const safeName = name.trim().replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 255);
    room.speedQuestions[slot].media = { assetId: crypto.randomUUID(), name: safeName, type, size: data.length, data };
    emitHostSpeedQuestions(room);
    ack({ ok: true, media: { name: safeName, type, size: data.length } });
  });
  socket.on('host:database:speed-media:get', ({ slot } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isDatabaseHost(room)) return ack({ ok: false, error: 'Không có quyền truy cập Database.' });
    if (!Number.isInteger(slot) || slot < 0 || slot >= room.speedQuestions.length) return ack({ ok: false, error: 'Ô Tăng tốc không hợp lệ.' });
    const media = room.speedQuestions[slot].media;
    if (!media) return ack({ ok: false, error: 'Ô này chưa có media.' });
    ack({ ok: true, media: { name: media.name, type: media.type, size: media.size, data: media.data } });
  });
  socket.on('host:database:speed-media:delete', ({ slot } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isDatabaseHost(room)) return ack({ ok: false, error: 'Không có quyền truy cập Database.' });
    if (!Number.isInteger(slot) || slot < 0 || slot >= room.speedQuestions.length) return ack({ ok: false, error: 'Ô Tăng tốc không hợp lệ.' });
    room.speedQuestions[slot].media = null;
    emitHostSpeedQuestions(room);
    ack({ ok: true });
  });
  socket.on('host:database:clear', (_payload, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isDatabaseHost(room)) return ack({ ok: false, error: 'Không có quyền truy cập Database.' });
    const deleted = room.questions.length;
    room.questions = [];
    room.speedQuestions = Array.from({length:4},(_,index)=>({...room.speedQuestions[index],prompt:'',answer:''}));
    room.obstacleCourse = {...room.obstacleCourse,
      rows:Array.from({length:4},()=>({answer:'',answerCells:Array(15).fill(''),question:''})),
      keyword:'',keywordQuestion:'',fullAnswer:''};
    room.finishRounds = Array.from({length:4},()=>Array.from({length:7},()=>({question:'',answer:''})));
    emitHostSpeedQuestions(room);
    emitProjectorObstacleAnswers(room);
    emitMcObstacleAnswers(room);
    emitDatabaseQuestionsUpdate(room);
    ack({ ok: true, questions: room.questions, deleted });
  });
  socket.on('host:database:import', ({ questions } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isDatabaseHost(room)) return ack({ ok: false, error: 'Không có quyền truy cập Database.' });
    if (!Array.isArray(questions) || !questions.length || questions.length > 2000) return ack({ ok: false, error: 'File phải có từ 1 đến 2000 câu hỏi.' });
    const imported = questions.map(question => normalizeQuestion(question)).filter(Boolean);
    if (imported.length !== questions.length) return ack({ ok: false, error: 'Dữ liệu nhập có câu hỏi không hợp lệ.' });
    room.questions.push(...imported);
    emitDatabaseQuestionsUpdate(room);
    ack({ ok: true, questions: room.questions, imported: imported.length });
  });
  socket.on('host:database:import-document', ({ questions, openingSheetIncluded = false, bonusSheetIncluded = false, speedQuestions, obstacleCourse, finishSheetIncluded = false, finishRounds } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isDatabaseHost(room)) return ack({ ok: false, error: 'Không có quyền truy cập Database.' });
    if (!Array.isArray(questions) || questions.length > 2000 || typeof openingSheetIncluded !== 'boolean' || typeof finishSheetIncluded !== 'boolean' || (speedQuestions !== null && (!Array.isArray(speedQuestions) || speedQuestions.length !== 4)) || (obstacleCourse !== null && obstacleCourse !== undefined && (!obstacleCourse || !Array.isArray(obstacleCourse.rows) || obstacleCourse.rows.length !== 4)) || (finishSheetIncluded && (!Array.isArray(finishRounds) || finishRounds.length !== 4 || finishRounds.some(round => !Array.isArray(round) || round.length !== 7))) || (finishRounds !== null && finishRounds !== undefined && (!Array.isArray(finishRounds) || finishRounds.length !== 4 || finishRounds.some(round => !Array.isArray(round) || round.length !== 7)))) return ack({ ok: false, error: 'Dữ liệu workbook không hợp lệ.' });
    const imported = questions.map(question => normalizeQuestion(question)).filter(Boolean);
    if (imported.length !== questions.length) return ack({ ok: false, error: 'Dữ liệu câu hỏi Khởi Động không hợp lệ.' });
    const normalizedSpeedQuestions = speedQuestions?.map(question => {
      if (!question || typeof question.prompt !== 'string' || question.prompt.length > 5000 || typeof question.answer !== 'string' || question.answer.length > 5000) return null;
      return { prompt: question.prompt, answer: question.answer };
    });
    const normalizedObstacleCourse = obstacleCourse ? {
      rows: obstacleCourse.rows.map(row => {
        if (!row || typeof row.answer !== 'string' || row.answer.length > 64 || typeof row.question !== 'string' || row.question.length > 5000) return null;
        const answerCells = Array.isArray(row.answerCells) && row.answerCells.length === 15 && row.answerCells.every(cell => typeof cell === 'string') ? row.answerCells : obstacleAnswerCells(row.answer);
        return { answer: answerCells.join(''), answerCells, question: row.question };
      }),
      keyword: obstacleCourse.keyword,
      keywordQuestion: obstacleCourse.keywordQuestion,
      fullAnswer: obstacleCourse.fullAnswer
    } : null;
    const normalizedFinishRounds = finishRounds?.map(round => round.map(item => {
      if (!item || typeof item.question !== 'string' || item.question.length > 5000 || typeof item.answer !== 'string' || item.answer.length > 5000) return null;
      return { question: item.question, answer: item.answer };
    }));
    if (normalizedSpeedQuestions?.some(question => !question) || normalizedObstacleCourse?.rows.some(row => !row) ||
      normalizedFinishRounds?.some(round => round.some(item => !item)) ||
      (normalizedObstacleCourse && [normalizedObstacleCourse.keyword, normalizedObstacleCourse.keywordQuestion, normalizedObstacleCourse.fullAnswer].some(value => typeof value !== 'string' || value.length > 5000)) ||
      (!imported.length && !normalizedSpeedQuestions?.some(question => question.prompt || question.answer) && !normalizedObstacleCourse?.rows.some(row => row.answer || row.question) && ![normalizedObstacleCourse?.keyword, normalizedObstacleCourse?.keywordQuestion, normalizedObstacleCourse?.fullAnswer].some(Boolean) && !normalizedFinishRounds?.some(round => round.some(item => item.question || item.answer)))) return ack({ ok: false, error: 'Dữ liệu câu hỏi trong workbook không hợp lệ hoặc workbook không có nội dung.' });
    if (typeof bonusSheetIncluded !== 'boolean') return ack({ ok: false, error: 'Dữ liệu sheet CHP không hợp lệ.' });
    room.questions = room.questions.filter(question => question.round === 'Câu hỏi phụ' ? !bonusSheetIncluded : !openingSheetIncluded);
    room.questions.push(...imported);
    normalizedSpeedQuestions?.forEach((question, index) => {
      room.speedQuestions[index].prompt = question.prompt;
      room.speedQuestions[index].answer = question.answer;
    });
    if (normalizedSpeedQuestions) emitHostSpeedQuestions(room);
    if (normalizedObstacleCourse) room.obstacleCourse = { ...normalizedObstacleCourse, media: room.obstacleCourse.media || null };
    if (normalizedObstacleCourse && room.roundMode === 'obstacle') {
      emitActiveRoundMedia(room);
      emitProjectorObstacleAnswers(room);
      emitMcObstacleAnswers(room);
    }
    if (finishSheetIncluded) room.finishRounds = normalizedFinishRounds;
    emitDatabaseQuestionsUpdate(room);
    ack({
      ok: true,
      questions: room.questions,
      imported: imported.length,
      speedQuestions: room.speedQuestions.map(slot => ({ prompt: slot.prompt, answer: slot.answer, media: slot.media ? { name: slot.media.name, type: slot.media.type, size: slot.media.size } : null })),
      obstacleCourse: normalizedObstacleCourse ? room.obstacleCourse : null,
      finishRounds: finishSheetIncluded ? room.finishRounds : null
    });
  });
  socket.on('host:database:add', ({ question } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isDatabaseHost(room)) return ack({ ok: false, error: 'Không có quyền truy cập Database.' });
    const normalized = normalizeQuestion(question);
    if (!normalized) return ack({ ok: false, error: 'Nội dung câu hỏi không hợp lệ.' });
    room.questions.push(normalized);
    emitDatabaseQuestionsUpdate(room);
    ack({ ok: true, questions: room.questions });
  });
  socket.on('host:database:update', ({ id, question } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isDatabaseHost(room)) return ack({ ok: false, error: 'Không có quyền truy cập Database.' });
    const index = room.questions.findIndex(item => item.id === id);
    if (index < 0) return ack({ ok: false, error: 'Không tìm thấy câu hỏi.' });
    const normalized = normalizeQuestion(question, id);
    if (!normalized) return ack({ ok: false, error: 'Dữ liệu câu hỏi không hợp lệ.' });
    room.questions[index] = normalized;
    emitDatabaseQuestionsUpdate(room);
    ack({ ok: true, questions: room.questions });
  });
  socket.on('host:database:updateGroup', ({ questions } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isDatabaseHost(room)) return ack({ ok: false, error: 'Không có quyền truy cập Database.' });
    if (!Array.isArray(questions) || !questions.length || questions.length > 2000) return ack({ ok: false, error: 'Danh sách câu hỏi cần lưu không hợp lệ.' });
    const updates = [];
    const seenIds = new Set();
    for (const update of questions) {
      if (!update || typeof update.id !== 'string' || seenIds.has(update.id)) return ack({ ok: false, error: 'Danh sách câu hỏi cần lưu không hợp lệ.' });
      seenIds.add(update.id);
      const index = room.questions.findIndex(item => item.id === update.id);
      if (index < 0) return ack({ ok: false, error: 'Không tìm thấy câu hỏi cần lưu.' });
      const current = room.questions[index];
      const normalized = normalizeQuestion({ ...current, round: update.round, prompt: update.prompt, answer: update.answer }, update.id);
      if (!normalized) return ack({ ok: false, error: 'Kiểm tra nội dung câu hỏi và điểm số trước khi lưu.' });
      updates.push({ index, question: normalized });
    }
    for (const update of updates) room.questions[update.index] = update.question;
    emitDatabaseQuestionsUpdate(room);
    ack({ ok: true, questions: room.questions });
  });
  socket.on('host:database:delete', ({ id } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isDatabaseHost(room)) return ack({ ok: false, error: 'Không có quyền truy cập Database.' });
    const originalLength = room.questions.length;
    room.questions = room.questions.filter(item => item.id !== id);
    if (room.questions.length === originalLength) return ack({ ok: false, error: 'Không tìm thấy câu hỏi.' });
    emitDatabaseQuestionsUpdate(room);
    ack({ ok: true, questions: room.questions });
  });
  socket.on('host:score', ({ playerId, delta } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || socket.data.role !== 'host' || room.hostId !== socket.id) return ack({ ok: false, error: 'Không có quyền Host.' });
    const p = room.players.get(playerId);
    if (!p) return ack({ ok: false, error: 'Không tìm thấy người chơi.' });
    p.score = Math.max(-9999, Math.min(9999, p.score + Math.max(-100, Math.min(1000, Number(delta) || 0))));
    emitRoom(room); ack({ ok: true });
  });
  socket.on('host:player:rename', ({ playerId, name } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    const player = room.players.get(playerId);
    if (!player) return ack({ ok: false, error: 'Không tìm thấy thí sinh.' });
    const newName = typeof name === 'string' ? clean(name, 24).trim() : '';
    if (!newName) return ack({ ok: false, error: 'Tên thí sinh không được để trống.' });
    if (newName === player.name) return ack({ ok: true });
    player.name = newName;
    for (const records of [room.buzzes, room.obstacleBuzzOrder, room.answers]) {
      for (const record of records) {
        if (record.playerId === player.id) record.name = newName;
      }
    }
    emitRoom(room);
    emitHostAnswers(room);
    ack({ ok: true });
  });
  socket.on('host:player:move', ({ playerId, direction } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!isHost(room)) return ack({ ok: false, error: 'Không có quyền Host.' });
    if (direction !== -1 && direction !== 1) return ack({ ok: false, error: 'Hướng di chuyển không hợp lệ.' });
    const order = scoreboardPlayerIds(room);
    const visibleOrder = room.roundMode === 'bonus' ? order.filter(id => room.bonusPlayerIds?.includes(id)) : order;
    const index = visibleOrder.indexOf(playerId);
    if (index === -1) return ack({ ok: false, error: 'Không tìm thấy người chơi.' });
    const targetId = visibleOrder[index + direction];
    if (targetId) {
      const from = order.indexOf(playerId);
      const to = order.indexOf(targetId);
      [order[from], order[to]] = [order[to], order[from]];
      room.scoreboardOrder = order;
      emitRoom(room);
    }
    ack({ ok: true });
  });
  socket.on('host:remove', ({ playerId } = {}, ack = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || socket.data.role !== 'host' || room.hostId !== socket.id) return ack({ ok: false, error: 'Không có quyền Host.' });
    const player = room.players.get(playerId);
    if (player) {
      const connection = io.sockets.sockets.get(player.socketId);
      if (connection) {
        connection.emit('player:kicked');
        connection.leave(room.code);
        connection.leave(`${room.code}:players`);
        connection.data.roomCode = null;
        connection.data.role = null;
        connection.data.playerId = null;
      }
      room.speedQuestion?.readiness.delete(player.socketId);
      room.players.delete(playerId);
      cancelPendingSpeedStart(room);
      room.answers = room.answers.filter(answer => answer.playerId !== playerId);
      if (room.spotlightPlayerId === playerId) room.spotlightPlayerId = null;
    }
    if (room.scoreboardOrder) room.scoreboardOrder = room.scoreboardOrder.filter(id => id !== playerId);
    if (room.bonusPlayerIds) room.bonusPlayerIds = room.bonusPlayerIds.filter(id => id !== playerId);
    emitRoom(room); emitHostAnswers(room); ack({ ok: true });
  });

  socket.on('disconnect', () => {
    const room = rooms.get(socket.data.roomCode); if (!room) return;
    if (socket.data.role === 'player') {
      const p = room.players.get(socket.data.playerId); if (p?.socketId === socket.id) { p.connected = false; p.focused = false; p.pingProbe = null; }
      room.speedQuestion?.readiness.delete(socket.id);
      cancelPendingSpeedStart(room);
      emitRoom(room);
    } else if (socket.data.role === 'projector' && room.speedQuestion) {
      room.speedQuestion.readiness.delete(socket.id);
      cancelPendingSpeedStart(room);
      emitRoom(room);
    }
    // Host room remains available for host rejoin while the process is alive.
  });
});

function normalizeQuestion(question, id = crypto.randomUUID()) {
  if (!question || typeof question !== 'object' || Array.isArray(question)) return null;
  const prompt = String(question.prompt || '').trim().slice(0, 5000);
  const points = Number(question.points);
  if (!prompt || !Number.isInteger(points) || points < -10000 || points > 10000) return null;
  const rawData = question.rawData && typeof question.rawData === 'object' && !Array.isArray(question.rawData) ? question.rawData : {};
  return {
    id,
    round: String(question.round || '').trim().slice(0, 120),
    prompt,
    answer: String(question.answer || '').trim().slice(0, 5000),
    notes: String(question.notes || '').trim().slice(0, 5000),
    points,
    sourceSheet: String(question.sourceSheet || '').trim().slice(0, 120),
    sourceRow: Number.isInteger(Number(question.sourceRow)) ? Number(question.sourceRow) : null,
    rawData: Object.fromEntries(Object.entries(rawData).slice(0, 40).map(([key, value]) => [String(key).slice(0, 100), String(value).slice(0, 1000)]))
  };
}

setInterval(() => {
  for (const room of rooms.values()) measureRoomPings(room);
}, playerPingIntervalMs).unref();
server.listen(PORT, () => console.log(`Olympia Buzzer running on port ${PORT}`));
