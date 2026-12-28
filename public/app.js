const socket = io();
const playerSessionKey='olympia-player-session';
let playerSession=null, playerConnectionId=null;
try{playerSession=JSON.parse(sessionStorage.getItem(playerSessionKey));}catch{}
const hostSessionKey='olympia-host-session';
let hostSession=null, hostConnectionId=null;
try{hostSession=JSON.parse(sessionStorage.getItem(hostSessionKey));}catch{}
const projectorPath='/projector';
const isProjectorPage=location.pathname.toLowerCase().replace(/\/$/,'')===projectorPath||new URLSearchParams(location.search).has('projector');
let projectorSession=null;
const $ = id => document.getElementById(id);
const views = ['home','hostSetup','playerSetup','mcSetup','projectorSetup','hostView','hostDatabase','playerView','projectorView'];
let role = null, roomCode = null, myId = null, latest = null, hostLink = null, audioCtx = null, projectorMasterGain = null, projectorVolume = 1, tickHandle = null, independentTickHandle = setInterval(updateIndependentTimer, 100), projectorAudioQueue = [], projectorAudioBuffers = new Map(), projectorAudioReady = false, projectorAudioLoading = new Map(), projectorAudioResumePending = false, projectorAudioGeneration = 0, projectorActiveAudioSources = new Set(), projectorOpeningMusicSource = null, projectorOpeningMusicKey = null, projectorOpeningMusicGeneration = 0, projectorOpeningAnimationTimeout = null, projectorOpeningPresentationActive = false, projectorFinishAnimationTimeout = null, projectorFinishPresentationActive = false, projectorFinishStartExitTimeout = null, databaseQuestions = [], introMediaSlots = Array(16).fill(null), speedQuestionSlots = Array.from({length:4},()=>({prompt:'',media:null})), obstacleCourse = {rows:Array.from({length:4},()=>({answer:'',question:''})),keyword:'',fullAnswer:'',media:null}, projectorObstacleAnswerCells = Array.from({length:4},()=>Array(15).fill('')), activeRoundMedia = null, activeRoundMediaVersion = 0, openingCorrectStreak = 0, openingStreakPlayerId = '', openingScorePending = false, activeSpeedQuestionSlot = null;
let finishRounds = Array.from({length:4},()=>Array.from({length:7},()=>({question:'',answer:''})));
let projectorMcNameMedia = null, projectorMcNameCue = null;
let projectorCreditsTimeout = null;
let hostIntroCredits = null;
let projectorObstacleQuestionTimeout = null;
let projectorObstacleVerdicts = {}, projectorObstacleMediaObjectUrl = null;
let hostObstacleRevealed = new Set(), hostObstacleMediaObjectUrl = null, hostObstacleRowSelected = null, hostObstacleVerdicts = {};
let selectedHostAnswerIds = new Set(), gradedHostAnswers = new Map();
const hostPlayerPings=new Map();
let serverClockOffsetMs = 0, serverClockSynchronized = false;
const finishAudioFiles={startVDCombined:'StartVDCombined.mp3',startTurnVD:'StartTurnVD.mp3',vd15:'VD15s.mp3',vd20:'VD20s.mp3',vd30:'VD30s.mp3',nshv:'NSHV.mp3',finishCorrect:'Correct.mp3',finishWrong:'FiveSecsForOtherContestants.mp3',finishStealWrong:'Wrong.mp3',correctHN:'CorrectHN.mp3',wrongHN:'WrongHN.mp3',correctCNV:'CorrectCNV.mp3',pickHNCombined:'PickHNCombined.mp3',openHN:'OpenHN.mp3',openAll:'OpenAll.mp3',openPiece:'OpenPiece.mp3',roundStartKD:'StartingKD.ogg',roundStartVCNV:'StartingVCNV.ogg',roundStartTT:'StartingTT.mp3',roundStartVD:'StartingVD.ogg',buzzCNV:'BuzzCNV.mp3',endTurnVD:'EndTurnVD.mp3'};
const hostCueAudioFiles={correctKD:'CorrectKD.mp3',introLmao:'Lmao.mp3',introRank2:'Rank2.ogg',introRank3:'Rank3.ogg',introRank4:'Rank4.ogg',introMC:'StartShow.mp3',introContestants:'Contestants.mp3',introCV1:'CV1.mp3',introCV2:'CV2.mp3',introCV3:'CV3.mp3',introCV4:'CV4.mp3',introAward:'Award.mp3',introDLDN:'DLDN.mp3',introEndShow:'EndShow.mp3',clap:'Clap.mp3',win:'Winner.mp3',cang1:'Cang1.mp3',cang2:'Cang2.mp3',cang3:'Cang3.mp3',correctDP:'CorrectHN.mp3',wrongDP:'WrongHN.mp3'};
function show(id){ views.forEach(v => $(v).classList.toggle('hidden',v!==id)); document.body.classList.toggle('player-active',id==='playerView'); document.body.classList.toggle('mc-active',id==='playerView'&&role==='mc'); document.body.classList.toggle('host-active',id==='hostView'||id==='hostDatabase'); document.body.classList.toggle('database-page-active',id==='hostDatabase'); document.body.classList.toggle('projector-active',id==='projectorView'); }
let toastTimeout;
function toast(msg,duration=2600){
 const notification=$('toast');
 clearTimeout(toastTimeout);
 notification.textContent=msg;
 notification.classList.remove('hidden');
 toastTimeout=setTimeout(()=>notification.classList.add('hidden'),duration);
}
function displayNow(){return serverClockSynchronized?performance.now()+serverClockOffsetMs:Date.now();}
function syncServerClock(){if(!socket.connected)return;const sentAt=performance.now();socket.timeout(5000).emit('time:sync',{},(error,response)=>{if(error){console.warn('Không đồng bộ được đồng hồ máy chủ:',error.message);return;}const receivedAt=performance.now();if(!Number.isFinite(response?.serverTime)){console.warn('Máy chủ trả về thời gian đồng bộ không hợp lệ.');return;}serverClockOffsetMs=response.serverTime-(sentAt+receivedAt)/2;serverClockSynchronized=true;reportSpeedMediaStatus();if(role==='player')syncPlayerBuzzer();updateTimer();updateIndependentTimer();});}
socket.on('player:ping',ack=>{if(typeof ack==='function')ack();});
function scoreboardPlayers(state){
 return state.roundMode==='bonus'?state.players.filter(player=>state.bonusPlayerIds?.includes(player.id)):state.players;
}
function canPlayerBuzz(now=displayNow()){
 if(!playerConnected()||!latest?.buzzerWindowId)return false;
 const me=latest.players.find(player=>player.id===myId);
 if(!me||me.reactionBuzzPending||reactionBuzzSubmission?.windowId===latest.buzzerWindowId)return false;
 if(latest.buzzerOpensAt>now)return false;
 if(latest.roundMode!=='obstacle'&&latest.deadline&&latest.deadline<=now)return false;
 if(latest.roundMode==='obstacle')return !me.obstacleBuzzUsed;
 if(latest.roundMode==='bonus')return Boolean(latest.bonusPlayerIds?.includes(myId)&&!me.buzzedAt);
 if(latest.roundMode==='finish'&&latest.finishPlayerId===myId)return false;
 return latest.buzzerAlwaysOpen?!me.buzzedAt:!latest.winnerId;
}
function setProjectorVolume(volume){
 if(!Number.isFinite(volume))return;
 projectorVolume=Math.max(0,Math.min(1,volume));
 if(projectorMasterGain)projectorMasterGain.gain.setTargetAtTime(projectorVolume,audioCtx.currentTime,.02);
 const percent=Math.round(projectorVolume*100);
 if(role==='projector'){
  document.querySelectorAll('#projectorView video, #projectorVideoOverlayContent video').forEach(video=>{
   video.volume=projectorVolume;
  });
  presentationYouTube?.setVolume?.(percent);
 }
 if(role==='host'&&$('projectorVolume')){
  $('projectorVolume').value=String(percent);
  $('projectorVolumeValue').value=`${percent}%`;
 }
}
function getProjectorOutput(){if(!projectorMasterGain){projectorMasterGain=audioCtx.createGain();projectorMasterGain.gain.value=projectorVolume;projectorMasterGain.connect(audioCtx.destination);}return projectorMasterGain;}
let projectorAudioVersions;
async function projectorAudioUrl(file){
 const url=`/Olympia%20Music/${encodeURIComponent(file)}`;
 projectorAudioVersions??=fetch('/projector-audio-versions').then(response=>{
  if(!response.ok)throw new Error('Không thể lấy phiên bản âm thanh.');
  return response.json();
 });
 try{
  const versions=await projectorAudioVersions;
  const version=versions[file];
  return version?`${url}?v=${encodeURIComponent(version)}`:url;
 }catch{
  projectorAudioVersions=undefined;
  return url;
 }
}
async function loadProjectorAudio(type){if(projectorAudioBuffers.has(type))return projectorAudioBuffers.get(type);if(projectorAudioLoading.has(type))return projectorAudioLoading.get(type);const loading=(async()=>{const context=audioCtx||(audioCtx=new (window.AudioContext||window.webkitAudioContext)());const files={summary:'SummarizeScore.oga',buzz:'Buzz.mp3',correct:'Correct.mp3',wrong:'Wrong.mp3',start:'StartKD.mp3',end:'EndKD.mp3',opening:'KD60s.mp3',musicA:'KDmusicA.mp3',musicB:'KDmusicB.mp3',musicC:'KDmusicC.mp3',blank:'Blank.ogg',vcnv15:'VCNV15s.mp3',tt20:'TT20s.mp3',tt30:'TT30s.mp3',tt40:'TT40s.mp3',speedQuestionOpen:'OpenQsTT.mp3',showAnswerVCNV:'ShowAnsVCNV.ogg',showAnswerTT:'ShowAnsTT.ogg'};const file=files[type]||finishAudioFiles[type]||hostCueAudioFiles[type];if(!file)throw new Error('Không tìm thấy tệp âm thanh.');const response=await fetch(await projectorAudioUrl(file));if(!response.ok)throw new Error(`Không tải được ${file} (${response.status}).`);const buffer=await context.decodeAudioData(await response.arrayBuffer());projectorAudioBuffers.set(type,buffer);return buffer;})();projectorAudioLoading.set(type,loading);try{return await loading;}finally{projectorAudioLoading.delete(type);}}
function playNextProjectorAudio(){if(role!=='projector'||!projectorAudioReady||!projectorAudioQueue.length)return;const type=projectorAudioQueue[0],buffer=projectorAudioBuffers.get(type);if(!buffer)return;const context=audioCtx;if(context.state!=='running'){if(!projectorAudioResumePending){projectorAudioResumePending=true;context.resume().then(()=>{projectorAudioResumePending=false;playNextProjectorAudio();}).catch(error=>{projectorAudioResumePending=false;toast(`Không thể tiếp tục phát âm thanh: ${error.message}`);});}return;}projectorAudioQueue.shift();const source=context.createBufferSource();source.buffer=buffer;source.connect(getProjectorOutput());projectorActiveAudioSources.add(source);source.onended=()=>{projectorActiveAudioSources.delete(source);playNextProjectorAudio();};source.start();}
function stopAllProjectorSfx(){if(role!=='projector')return;clearProjectorSummary();stopBonusAudio();projectorAudioQueue=[];projectorAudioGeneration++;projectorOpeningMusicGeneration++;const sources=[...projectorActiveAudioSources];projectorActiveAudioSources.clear();for(const source of sources){try{source.stop();}catch{}source.disconnect();}if(projectorOpeningMusicSource){const music=projectorOpeningMusicSource;projectorOpeningMusicSource=null;try{music.stop();}catch{}music.disconnect();}}
function clearProjectorOpeningAnimationTimeout(){if(projectorOpeningAnimationTimeout){clearTimeout(projectorOpeningAnimationTimeout);projectorOpeningAnimationTimeout=null;}}
function startProjectorOpeningEntrance(){
 if(role!=='projector')return;
 const view=$('projectorView');
 clearProjectorOpeningAnimationTimeout();
 view.classList.remove('projector-opening-exiting','projector-opening-entering');
 view.classList.add('projector-opening-hidden');
 void view.offsetWidth;
 projectorOpeningAnimationTimeout=setTimeout(()=>{
  projectorOpeningAnimationTimeout=null;
  if(role!=='projector'||latest?.roundMode!=='opening')return;
  view.classList.remove('projector-opening-hidden');
  void view.offsetWidth;
  view.classList.add('projector-opening-entering');
 },4000);
}
function startProjectorOpeningExit(){if(role!=='projector')return;const view=$('projectorView'),wasHidden=view.classList.contains('projector-opening-hidden');clearProjectorOpeningAnimationTimeout();view.classList.remove('projector-opening-entering');if(wasHidden){view.classList.add('projector-opening-hidden');view.classList.remove('projector-opening-exiting');return;}view.classList.remove('projector-opening-exiting');void view.offsetWidth;view.classList.add('projector-opening-exiting');projectorOpeningAnimationTimeout=setTimeout(()=>{view.classList.remove('projector-opening-exiting');view.classList.add('projector-opening-hidden');projectorOpeningAnimationTimeout=null;},1800);}
function clearProjectorFinishAnimationTimeout(){if(projectorFinishAnimationTimeout){clearTimeout(projectorFinishAnimationTimeout);projectorFinishAnimationTimeout=null;}}
function clearProjectorObstacleQuestionTimeout(){if(projectorObstacleQuestionTimeout){clearTimeout(projectorObstacleQuestionTimeout);projectorObstacleQuestionTimeout=null;}}
function hideProjectorObstacleQuestion(animated=true){if(role!=='projector')return;clearProjectorObstacleQuestionTimeout();const view=$('projectorView'),question=$('projectorObstacleQuestion').parentElement;if(view.classList.contains('projector-obstacle-question-hidden'))return;view.classList.remove('projector-obstacle-question-entering','projector-obstacle-question-exiting');if(!animated){view.classList.add('projector-obstacle-question-hidden');return;}void question.offsetWidth;view.classList.add('projector-obstacle-question-exiting');projectorObstacleQuestionTimeout=setTimeout(()=>{view.classList.remove('projector-obstacle-question-exiting');view.classList.add('projector-obstacle-question-hidden');projectorObstacleQuestionTimeout=null;},800);}
function scheduleProjectorObstacleQuestionEntrance(){if(role!=='projector'||latest?.roundMode!=='obstacle'||!latest.obstacleStarted)return;const view=$('projectorView');if(!view.classList.contains('projector-obstacle-question-hidden')&&!view.classList.contains('projector-obstacle-question-exiting'))return;clearProjectorObstacleQuestionTimeout();projectorObstacleQuestionTimeout=setTimeout(()=>{view.classList.remove('projector-obstacle-question-hidden','projector-obstacle-question-exiting');void $('projectorObstacleQuestion').parentElement.offsetWidth;view.classList.add('projector-obstacle-question-entering');projectorObstacleQuestionTimeout=setTimeout(()=>{view.classList.remove('projector-obstacle-question-entering');projectorObstacleQuestionTimeout=null;},800);},2000);}
function syncProjectorObstacleQuestionPresentation(state,previous){const view=$('projectorView'),obstacle=state.roundMode==='obstacle',started=obstacle&&Boolean(state.obstacleStarted);if(!started){clearProjectorObstacleQuestionTimeout();view.classList.remove('projector-obstacle-question-entering','projector-obstacle-question-exiting','projector-obstacle-question-hidden');return;}if(!previous||previous.roundMode!=='obstacle'||!previous.obstacleStarted){clearProjectorObstacleQuestionTimeout();view.classList.remove('projector-obstacle-question-entering','projector-obstacle-question-exiting');view.classList.add('projector-obstacle-question-hidden');}}
function startProjectorFinishEntrance(){
 if(role!=='projector')return;
 const view=$('projectorView');
 clearProjectorFinishAnimationTimeout();
 view.classList.remove('projector-finish-exiting','projector-finish-entering');
 view.classList.add('projector-finish-hidden');
 void view.offsetWidth;
 view.classList.remove('projector-finish-hidden');
 view.classList.add('projector-finish-entering');
}
function startProjectorFinishExit(){if(role!=='projector')return;const view=$('projectorView'),wasHidden=view.classList.contains('projector-finish-hidden');clearProjectorFinishAnimationTimeout();view.classList.remove('projector-finish-entering');if(wasHidden){view.classList.add('projector-finish-hidden');view.classList.remove('projector-finish-exiting');return;}view.classList.remove('projector-finish-exiting');void view.offsetWidth;view.classList.add('projector-finish-exiting');projectorFinishAnimationTimeout=setTimeout(()=>{view.classList.remove('projector-finish-exiting');view.classList.add('projector-finish-hidden');projectorFinishAnimationTimeout=null;},1800);}
function showProjectorFinishStartGraphic(){if(role!=='projector')return;const graphic=$('projectorFinishStartGraphic');if(projectorFinishStartExitTimeout){clearTimeout(projectorFinishStartExitTimeout);projectorFinishStartExitTimeout=null;}renderProjectorFinishStartGraphic();graphic.classList.remove('hidden','projector-finish-starting','projector-finish-start-exiting');void graphic.offsetWidth;graphic.classList.add('projector-finish-starting');}
function hideProjectorFinishStartGraphic(){const graphic=$('projectorFinishStartGraphic');if(!graphic)return;if(projectorFinishStartExitTimeout){clearTimeout(projectorFinishStartExitTimeout);projectorFinishStartExitTimeout=null;}graphic.classList.remove('projector-finish-starting','projector-finish-start-exiting');graphic.classList.add('hidden');}
function scheduleProjectorFinishStartGraphicExit(){const graphic=$('projectorFinishStartGraphic');if(!graphic||graphic.classList.contains('hidden'))return;if(projectorFinishStartExitTimeout)clearTimeout(projectorFinishStartExitTimeout);graphic.classList.remove('projector-finish-start-exiting');void graphic.offsetWidth;graphic.classList.add('projector-finish-start-exiting');projectorFinishStartExitTimeout=setTimeout(()=>{graphic.classList.remove('projector-finish-start-exiting','projector-finish-starting');graphic.classList.add('hidden');projectorFinishStartExitTimeout=null;},1700);}
function renderProjectorFinishStartGraphic(state=latest){
 const graphic=$('projectorFinishStartGraphic');
 const selectedPoints=state?.finishQuestionPointsSequence||[];
 const extended=Boolean(state?.finishAllowFortyQuestionFour);
 for(const row of graphic.querySelectorAll('.projector-finish-point-row')){
  const points=Number(row.querySelector('[data-finish-point-tile]').dataset.finishPointTile);
  row.classList.toggle('hidden',points===40&&!extended);
  const positions=selectedPoints.map((value,index)=>value===points?index+1:null).filter(Boolean);
  row.querySelectorAll('[data-finish-question]').forEach((marker,index)=>{
   const position=extended?positions[index]:Number(marker.dataset.finishQuestion);
   const selected=selectedPoints[position-1]===points;
   marker.classList.toggle('is-selected',selected);
   const label=extended&&selected?String(position):'';
   if(marker.textContent!==label)marker.textContent=label;
  });
 }
}
async function queueProjectorAudio(type){if(!['buzz','correct','wrong','start','end','opening','blank','vcnv15','tt20','tt30','tt40','speedQuestionOpen','showAnswerVCNV','showAnswerTT',...Object.keys(finishAudioFiles),...Object.keys(hostCueAudioFiles)].includes(type))return;const generation=projectorAudioGeneration;projectorAudioQueue.push(type);if(!projectorAudioBuffers.has(type)){try{await loadProjectorAudio(type);}catch(error){projectorAudioQueue=projectorAudioQueue.filter(item=>item!==type);toast(`Không thể tải âm thanh máy chiếu: ${error.message}`);return;}}if(generation!==projectorAudioGeneration)return;playNextProjectorAudio();}
function queueProjectorBuzz(){queueProjectorAudio('buzz');}
function syncProjectorOpeningMusic(state,force=false){
 if(role!=='projector')return;
 let desired=null;
 if(state?.openingQuestionMode==='o27'&&Number.isInteger(state.openingQuestionIndex)&&Number.isInteger(state.openingEmptyQuestionNumber)){
  const questionNumber=state.openingQuestionIndex+1;
  const emptyNumber=state.openingEmptyQuestionNumber;
  const midpoint=Math.floor(emptyNumber/2);
  if(questionNumber>=1&&questionNumber<=midpoint)desired='musicA';
  else if(questionNumber===emptyNumber-1)desired='musicC';
  else if(questionNumber>=midpoint+1&&questionNumber<=emptyNumber-2)desired='musicB';
 }
 if(!force&&desired===projectorOpeningMusicKey)return;
 projectorOpeningMusicKey=desired;
 const generation=++projectorOpeningMusicGeneration;
 if(projectorOpeningMusicSource){const source=projectorOpeningMusicSource;projectorOpeningMusicSource=null;source.stop();source.disconnect();}
 if(!desired||!projectorAudioReady)return;
 loadProjectorAudio(desired).then(buffer=>{
  if(generation!==projectorOpeningMusicGeneration||desired!==projectorOpeningMusicKey||!projectorAudioReady)return;
  if(audioCtx.state!=='running')return audioCtx.resume().then(()=>{if(generation===projectorOpeningMusicGeneration)startProjectorOpeningMusic(desired,buffer);}).catch(error=>toast(`Không thể tiếp tục nhạc Khởi động: ${error.message}`));
  startProjectorOpeningMusic(desired,buffer);
 }).catch(error=>{
  if(generation===projectorOpeningMusicGeneration)toast(`Không thể tải nhạc Khởi động: ${error.message}`);
 });
}
function startProjectorOpeningMusic(type,buffer){
 if(role!=='projector'||!projectorAudioReady||projectorOpeningMusicKey!==type)return;
 const source=audioCtx.createBufferSource();
 source.buffer=buffer;
 source.loop=type==='musicA'||type==='musicB';
 source.connect(getProjectorOutput());
 source.onended=()=>{if(projectorOpeningMusicSource===source)projectorOpeningMusicSource=null;};
 projectorOpeningMusicSource=source;
 source.start();
}
function resumeProjectorAudio(){
 const context=audioCtx||(audioCtx=new (window.AudioContext||window.webkitAudioContext)());
 return context.resume();
}
async function unlockProjectorAudio({silent=false}={}){
 if(role!=='projector')return;
 try{
  await resumeProjectorAudio();
  await Promise.all(['buzz','correct','wrong','start','end','opening','vcnv15','tt20','tt30','tt40','speedQuestionOpen','showAnswerVCNV','showAnswerTT',...Object.keys(finishAudioFiles)].map(loadProjectorAudio));
  projectorAudioReady=true;
  playNextProjectorAudio();
  syncProjectorOpeningMusic(latest,true);
  if(!silent)toast('Âm thanh máy chiếu đã bật.');
 }catch(error){
  projectorAudioReady=false;
  toast(`Không thể bật âm thanh máy chiếu: ${error.message}`);
 }
}
function emitAck(event,data={}){
 if(role==='host'&&(!socket.connected||hostConnectionId!==socket.id)){
  return Promise.resolve({ok:false,error:'Đang kết nối lại vào phòng Host.'});
 }
 return new Promise(resolve=>socket.emit(event,data,r=>resolve(r||{ok:false,error:'Không nhận được phản hồi từ máy chủ.'})));
}
function playerConnected(){return role==='player'&&socket.connected&&socket.id===playerConnectionId;}
function reportPlayerFocus(){if(playerConnected())socket.emit('player:focus',{focused:document.visibilityState==='visible'&&document.hasFocus()});}
window.addEventListener('focus',reportPlayerFocus);
window.addEventListener('blur',reportPlayerFocus);
document.addEventListener('visibilitychange',reportPlayerFocus);
document.addEventListener('keydown',event=>{
 if(role!=='host'||$('hostView').classList.contains('hidden')||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;
 if(event.repeat)return;
 if(event.target instanceof Element&&event.target.closest('#hostLayoutOptions,input,textarea,select,[contenteditable="true"]'))return;
 const buttons=latest?.roundMode==='finish'?{c:$('finishCorrect'),x:$('finishWrong'),b:$('finishBlank'),ArrowRight:$('nextFinishQuestion'),ArrowLeft:$('previousFinishQuestion')}:latest?.roundMode==='opening'?{ArrowUp:$('openingAnswerCorrect'),ArrowDown:$('openingAnswerIncorrect'),ArrowRight:$('nextOpeningQuestion'),ArrowLeft:$('previousOpeningQuestion'),z:$('startFiveSecondTimer'),b:$('playBlankSound')}:{};
 const button=buttons[event.key.length===1?event.key.toLowerCase():event.key];
 if(!button)return;
 event.preventDefault();
 if(!button.disabled)button.click();
});
$('goHost').onclick=()=>show('hostSetup'); $('goPlayer').onclick=()=>show('playerSetup'); document.querySelectorAll('[data-back]').forEach(b=>b.onclick=()=>show('home'));
const hostLayoutStorageKey='olympia-host-layout';
const hostLayoutOptions=$('hostLayoutOptions');
const hostPanelOptions=Array.from(hostLayoutOptions.querySelectorAll('input[aria-controls]'),input=>({
 input,
 panel:$(input.getAttribute('aria-controls'))
}));
try{
 const hiddenPanels=JSON.parse(localStorage.getItem(hostLayoutStorageKey));
 if(Array.isArray(hiddenPanels)){
  for(const {input,panel} of hostPanelOptions)input.checked=!hiddenPanels.includes(panel.id);
 }
}catch{}
function applyHostPanelVisibility(){
 const hiddenPanels=[];
 for(const {input,panel} of hostPanelOptions){
  panel.hidden=!input.checked;
  if(panel.hidden)hiddenPanels.push(panel.id);
 }
 return hiddenPanels;
}
function saveHostLayout(){
 const hiddenPanels=applyHostPanelVisibility();
 try{localStorage.setItem(hostLayoutStorageKey,JSON.stringify(hiddenPanels));}catch{}
}
applyHostPanelVisibility();
hostLayoutOptions.addEventListener('change',saveHostLayout);
$('showAllHostPanels').onclick=()=>{
 for(const {input} of hostPanelOptions)input.checked=true;
 saveHostLayout();
};
function saveHostSession(session){
 hostSession=session;
 try{
  if(session)sessionStorage.setItem(hostSessionKey,JSON.stringify(session));
  else sessionStorage.removeItem(hostSessionKey);
 }catch{}
}
function showHostSession(result){
 const wasInDatabase=role==='host'&&!$('hostDatabase').classList.contains('hidden');
 hostPlayerPings.clear();
 role='host';
 hostConnectionId=socket.id;
 roomCode=result.state.code;
 hostLink=`${location.origin}/?room=${roomCode}`;
 $('hostCode').textContent=roomCode;
 $('hostRoomPassword').textContent=result.password;
 $('hostAnswerNote').value=result.mcAnswer||'';
 $('hostMcName').value=result.introMcName||'';
 hostIntroCredits=result.introCredits;
 activeSpeedQuestionSlot=result.activeSpeedQuestionSlot??null;
 if(result.state.roundMode==='obstacle'){
  hostObstacleRowSelected=result.state.obstacleSelectedRow;
  hostObstacleVerdicts=Object.fromEntries((result.state.obstacleDisplayRows||[]).map((row,index)=>[index+1,row.verdict]));
 }
 show(wasInDatabase?'hostDatabase':'hostView');
 render(result.state);
 renderAnswers(result.answers||[]);
 return loadDatabase();
}
function leaveHostSession(message){
 saveHostSession(null);
 hostPlayerPings.clear();
 role=null;roomCode=null;latest=null;hostLink=null;hostConnectionId=null;
 if($('hostCreditsDialog').open)$('hostCreditsDialog').close();
 show('hostSetup');
 toast(message);
}
socket.on('host:replaced',()=>{
 if(role==='host')leaveHostSession('Phiên Host đã được mở ở một tab khác.');
});
$('createRoom').onclick=async()=>{
 if(!socket.connected)return toast('Đang chờ kết nối máy chủ.');
 const teams=$('teams').value.split('\n').map(x=>x.trim()).filter(Boolean);
 const passwordInput=$('seasonPassword');
 if(!passwordInput.value){passwordInput.focus();return toast('Hãy nhập mật khẩu mùa giải.');}
 const r=await emitAck('host:create',{hostName:$('hostName').value,duration:$('duration').value,teams,seasonPassword:passwordInput.value});
 if(r.ok)passwordInput.value='';
 if(!r.ok)return toast(r.error);
 saveHostSession({code:r.code,resumeToken:r.resumeToken});
 const url=new URL(location.href);
 if(url.searchParams.has('room')){
  url.searchParams.delete('room');
  history.replaceState(null,'',url);
 }
 await showHostSession(r);
};
async function selectHostRound(data){
 activeSpeedQuestionSlot=null;
 if(data.round==='obstacle'){hostObstacleRevealed.clear();hostObstacleRowSelected=null;hostObstacleVerdicts={};activeRoundMedia=null;renderHostObstacleBoard();}
 const result=await emitAck('host:round-mode',data);
 if(!result.ok){toast(result.error);return false;}
 const hiddenPanels={
  opening:['hostClockPanel','hostAnswersPanel'],
  finish:['hostClockPanel','hostAnswersPanel'],
  bonus:['hostClockPanel','hostAnswersPanel'],
  obstacle:['hostBuzzesPanel'],
  speed:['hostBuzzesPanel']
 }[data.round];
 if(hiddenPanels){
  for(const {input,panel} of hostPanelOptions)input.checked=!hiddenPanels.includes(panel.id);
  saveHostLayout();
 }
 $('hostQuestionInput').value='';
 setHostAnswerNote('');
 openedBonusQuestionId=null;
 activeSpeedQuestionSlot=null;
 resetAnswerRevealControl();
 updateHostRoundButtons(data.round);
 const soundType={opening:'roundStartKD',obstacle:'roundStartVCNV',speed:'roundStartTT',finish:'roundStartVD'}[data.round];
 if(soundType){
  const soundResult=await emitAck('host:opening:audio',{type:soundType});
  if(!soundResult.ok)toast(soundResult.error);
 }
 return true;
}
function chooseBonusPlayers(){
 const list=$('bonusPlayersList');
 list.replaceChildren();
 for(const player of latest?.players||[]){
  const label=document.createElement('label'),input=document.createElement('input');
  input.type='checkbox';
  input.value=player.id;
  input.checked=Boolean(latest.bonusPlayerIds?.includes(player.id));
  label.append(input,document.createTextNode(player.name));
  list.append(label);
 }
 if(!list.childElementCount)list.textContent='Chưa có thí sinh trong phòng.';
 $('confirmBonusPlayers').disabled=!list.querySelector('input:checked');
 $('bonusPlayersDialog').showModal();
}
$('bonusPlayersList').onchange=event=>{$('confirmBonusPlayers').disabled=!event.currentTarget.querySelector('input:checked');};
$('cancelBonusPlayers').onclick=()=>$('bonusPlayersDialog').close();
$('bonusPlayersForm').onsubmit=async event=>{
 event.preventDefault();
 const bonusPlayerIds=[...$('bonusPlayersList').querySelectorAll('input:checked')].map(input=>input.value);
 if(!bonusPlayerIds.length)return;
 const button=$('confirmBonusPlayers');
 button.disabled=true;
 try{
  if(await selectHostRound({round:'bonus',bonusPlayerIds}))$('bonusPlayersDialog').close();
 }finally{button.disabled=!$('bonusPlayersList').querySelector('input:checked');}
};
$('hostView').querySelectorAll('[data-host-round]').forEach(button=>button.addEventListener('click',()=>{
 const round=button.dataset.hostRound;
 if(round==='bonus'){chooseBonusPlayers();return;}
 selectHostRound({round});
}));
$('hostView').querySelectorAll('[data-intro-media-play]').forEach(button=>button.addEventListener('click',async()=>{
 const result=await emitAck('host:intro:play',{slot:Number(button.dataset.introMediaPlay)});
 if(!result.ok)toast(result.error);
}));
$('hostObstaclePicture').addEventListener('click',async event=>{const button=event.target.closest('[data-obstacle-tile]');if(!button||!latest?.obstaclePictureOpen)return;const tile=button.dataset.obstacleTile;hostObstacleRevealed.has(tile)?hostObstacleRevealed.delete(tile):hostObstacleRevealed.add(tile);renderHostObstacleBoard();const result=await emitAck('host:obstacle:reveal',{tile,open:hostObstacleRevealed.has(tile)});if(!result.ok)toast(result.error);const soundResult=await emitAck('host:opening:audio',{type:'openPiece'});if(!soundResult.ok)toast(soundResult.error);});
document.querySelectorAll('[data-obstacle-reveal]').forEach(button=>button.addEventListener('click',async()=>{if(!latest?.obstaclePictureOpen)return;const tile=button.dataset.obstacleReveal;hostObstacleRevealed.has(tile)?hostObstacleRevealed.delete(tile):hostObstacleRevealed.add(tile);renderHostObstacleBoard();const result=await emitAck('host:obstacle:reveal',{tile,open:hostObstacleRevealed.has(tile)});if(!result.ok)toast(result.error);const soundResult=await emitAck('host:opening:audio',{type:'openPiece'});if(!soundResult.ok)toast(soundResult.error);}));
document.querySelectorAll('[data-obstacle-judge]').forEach(button=>button.addEventListener('click',async()=>{const tile=button.dataset.obstacleJudge,verdict=button.dataset.verdict;hostObstacleVerdicts[tile]=verdict;renderHostObstacleBoard();const result=await emitAck('host:obstacle:verdict',{row:Number(tile),verdict});if(!result.ok)toast(result.error);if(verdict==='S'){const soundResult=await emitAck('host:opening:audio',{type:'wrongHN'});if(!soundResult.ok)toast(soundResult.error);}}));
document.querySelectorAll('[data-obstacle-row-reveal]').forEach(button=>button.addEventListener('click',async()=>{
 if(latest?.obstaclePictureOpen)return;
 const row=Number(button.dataset.obstacleRowReveal),entry=row===5?null:obstacleCourse.rows[row-1],question=row===5?obstacleCourse.keywordQuestion:entry?.question,answer=row===5?obstacleCourse.keyword:entry?.answer;
 const soundResult=await emitAck('host:opening:audio',{type:'pickHNCombined'});if(!soundResult.ok)toast(soundResult.error);
 const selectedResult=await emitAck('host:obstacle:row-selected',{row});if(!selectedResult.ok)toast(selectedResult.error);
 if(!question?.trim())return toast(`Chưa có câu hỏi hàng ngang ${row} trong Database.`);
 $('hostQuestionInput').value=question;setHostAnswerNote(answer||'');
 const result=await emitAck('host:question',{question,resetBuzzer:true,obstacleRow:row});if(!result.ok)return toast(result.error);
 hostObstacleRowSelected=row;renderHostObstacleBoard();
}));
$('hostObstacleOpenPicture').addEventListener('click',async()=>{const result=await emitAck('host:obstacle:picture-open');if(!result.ok)toast(result.error);});
$('hostObstacleStart').addEventListener('click',async()=>{const result=await emitAck('host:obstacle:start');if(!result.ok)return toast(result.error);const audioResult=await emitAck('host:opening:audio',{type:'openHN'});if(!audioResult.ok)toast(audioResult.error);});
$('hostObstacleRevealAll').onclick=async()=>{if(!latest?.obstaclePictureOpen)return;for(let tile=1;tile<=5;tile++)hostObstacleRevealed.add(String(tile));hostObstacleVerdicts=Object.fromEntries([1,2,3,4,5].map(row=>[row,'Đ']));renderHostObstacleBoard();const result=await emitAck('host:obstacle:reveal',{all:true});if(!result.ok)toast(result.error);const soundResult=await emitAck('host:opening:audio',{type:'openAll'});if(!soundResult.ok)toast(soundResult.error);};
document.querySelectorAll('[data-projector-sound]').forEach(button=>button.addEventListener('click',async()=>{
 const type=button.dataset.projectorSound;
 const timedCue=['introMC','introDLDN','introEndShow'].includes(type);
 const clickedAt=timedCue&&serverClockSynchronized?displayNow():undefined;
 const result=await emitAck('host:opening:audio',{type,clickedAt});
 if(!result.ok)toast(result.error);
}));
$('hostMcNameForm').addEventListener('submit',async event=>{
 event.preventDefault();
 const input=$('hostMcName'),button=$('saveHostMcName'),draft=input.value;
 if(role!=='host'||button.disabled)return;
 const name=draft.trim();
 if(!name)return toast('Hãy nhập tên MC.');
 if(!socket.connected||hostConnectionId!==socket.id)return toast('Đang kết nối lại vào phòng Host.');
 const session=hostSession;
 button.disabled=true;
 try{
  const result=await socket.timeout(5000).emitWithAck('host:intro:mc-name:set',{name});
  if(hostSession!==session)return;
  if(!result.ok)return toast(result.error);
  if(input.value===draft)input.value=result.introMcName;
  toast('Đã lưu tên MC.');
 }catch{
  if(hostSession===session)toast('Không nhận được xác nhận lưu tên MC.');
 }finally{
  button.disabled=false;
 }
});
const hostCreditsDialog=$('hostCreditsDialog'),hostCreditsForm=$('hostCreditsForm');
const hostCreditsFields=$('hostCreditsFields'),hostCreditsError=$('hostCreditsError');
$('openHostCredits').onclick=()=>{
 if(role!=='host'||!hostIntroCredits||hostCreditsDialog.open||hostCreditsFields.disabled)return;
 for(const field of ['title','production','copyright'])hostCreditsForm.elements.namedItem(field).value=hostIntroCredits[field];
 const template=$('hostCreditsEntryTemplate');
 const entries=hostIntroCredits.entries.map(({role,name},index)=>{
  const fields=template.content.cloneNode(true);
  const roleInput=fields.querySelector('[name="creditRole"]'),nameInput=fields.querySelector('[name="creditName"]');
  roleInput.value=role;
  nameInput.value=name;
  roleInput.setAttribute('aria-label',`Chức danh ${index+1}`);
  nameInput.setAttribute('aria-label',`Nội dung mục ${index+1}`);
  return fields;
 });
 $('hostCreditsEntries').replaceChildren(...entries);
 hostCreditsError.hidden=true;
 hostCreditsDialog.showModal();
};
$('cancelHostCredits').onclick=()=>hostCreditsDialog.close();
hostCreditsDialog.addEventListener('cancel',event=>{
 if(hostCreditsFields.disabled)event.preventDefault();
});
hostCreditsForm.addEventListener('submit',async event=>{
 event.preventDefault();
 if(role!=='host'||hostCreditsFields.disabled)return;
 const data=new FormData(hostCreditsForm),names=data.getAll('creditName');
 const credits={
  title:data.get('title'),
  entries:data.getAll('creditRole').map((role,index)=>({role,name:names[index]})),
  production:data.get('production'),
  copyright:data.get('copyright')
 };
 const session=hostSession;
 hostCreditsError.hidden=true;
 hostCreditsFields.disabled=true;
 try{
  if(!socket.connected||hostConnectionId!==socket.id)throw new Error('Đang kết nối lại vào phòng Host.');
  const result=await socket.timeout(5000).emitWithAck('host:intro:credits:set',{credits});
  if(hostSession!==session)return;
  if(!result.ok){
   hostCreditsError.textContent=result.error;
   hostCreditsError.hidden=false;
   return;
  }
  hostIntroCredits=result.introCredits;
  hostCreditsDialog.close();
  toast('Đã lưu Credits.');
 }catch{
  if(hostSession!==session)return;
  hostCreditsError.textContent=socket.connected&&hostConnectionId===socket.id
   ? 'Không nhận được xác nhận lưu Credits.'
   : 'Đang kết nối lại vào phòng Host.';
  hostCreditsError.hidden=false;
 }finally{
  hostCreditsFields.disabled=false;
 }
});
$('gradeAnswers').onclick=()=>{
 const correctAnswerIds=latestHostAnswers.filter(answer=>selectedHostAnswerIds.has(answer.id)).map(answer=>answer.id);
 emitAck('host:answers:grade',{correctAnswerIds}).then(async result=>{
  if(!result.ok)return toast(result.error);
  for(const grade of result.grades||[]){gradedHostAnswers.set(grade.answerId,grade.correct);const answer=latestHostAnswers.find(item=>item.id===grade.answerId);if(answer){answer.gradedCorrect=grade.correct;answer.pointsAwarded=grade.pointsAwarded;}}
  if(result.obstacleRow&&result.obstacleVerdict){hostObstacleVerdicts[result.obstacleRow]=result.obstacleVerdict;renderHostObstacleBoard();}
  selectedHostAnswerIds.clear();
  renderAnswers(latestHostAnswers);
  const audioResult=await emitAck('host:opening:audio',{type:result.correctCount>0?'correctHN':'wrongHN'});
  if(!audioResult.ok)toast(audioResult.error);
  toast(`Đã cộng điểm cho ${result.correctCount} đáp án đúng.`);
 });
};
let finishSelectionResetTimer=null;
$('finishPlayerSelect').addEventListener('change',()=>{clearTimeout(finishSelectionResetTimer);$('startFinishRound').disabled=!$('finishPlayerSelect').value;refreshFinishCommitButton();});
$('startFinishRound').onclick=async()=>{
 const result=await emitAck('host:finish:start',{
  playerId:$('finishPlayerSelect').value,
  allowFortyQuestionFour:$('finishAllowFortyQuestionFour').checked
 });
 if(!result.ok)return toast(result.error);
 clearTimeout(finishSelectionResetTimer);
 $('hostQuestionInput').value='';
 toast('Đã chọn thí sinh Về đích; chuông của thí sinh này bị khóa.');
};
$('finishNshv').onclick=async()=>{const result=await emitAck('host:finish:nshv');if(!result.ok)toast(result.error);};
$('finishBlank').onclick=async()=>{const result=await emitAck('host:opening:audio',{type:'blank'});if(!result.ok)toast(result.error);};
let finishScorePending=false;
$('finishCorrect').onclick=async()=>{
 if(finishScorePending)return;
 finishScorePending=true;
 syncCorrectButtons();
 const result=await emitAck('host:finish:judge',{correct:true});
 finishScorePending=false;
 syncCorrectButtons();
 if(!result.ok)toast(result.error);
};
$('finishWrong').onclick=async()=>{const result=await emitAck('host:finish:judge',{correct:false});if(!result.ok)toast(result.error);};
for(const seconds of [15,20,30])$(`finishTimer${seconds}`).onclick=async()=>{const result=await emitAck('host:finish:timer',{seconds});if(!result.ok)toast(result.error);};
$('finishRoundSelect').addEventListener('change',()=>{clearTimeout(finishSelectionResetTimer);refreshFinishCommitButton();});
$('finishAllowFortyQuestionFour').addEventListener('change',refreshFinishCommitButton);
document.querySelectorAll('.finish-question-choice-grid input[type="radio"]').forEach(input=>input.addEventListener('change',refreshFinishCommitButton));
refreshFinishCommitButton();
let bonusAudioSource=null,bonusAudioGeneration=0;
function stopBonusAudio(){bonusAudioGeneration++;if(bonusAudioSource){try{bonusAudioSource.stop();}catch{}bonusAudioSource.disconnect();bonusAudioSource=null;}}
socket.on('projector:bonus:audio',async({playing,offset=0}={})=>{
 if(role!=='projector')return;
 stopBonusAudio();
 if(!playing)return;
 const generation=bonusAudioGeneration,requestedAt=performance.now();
 try{
  const buffer=await loadProjectorAudio('vd15');
  if(generation!==bonusAudioGeneration||!projectorAudioReady)return;
  await audioCtx.resume();
  if(generation!==bonusAudioGeneration)return;
  const position=offset+(performance.now()-requestedAt)/1000;
  if(position>=buffer.duration)return;
  const source=audioCtx.createBufferSource();source.buffer=buffer;source.connect(getProjectorOutput());bonusAudioSource=source;
  source.onended=()=>{if(bonusAudioSource===source)bonusAudioSource=null;source.disconnect();};
  source.start(0,position);
 }catch(error){toast(`Không thể phát âm thanh Câu hỏi phụ: ${error.message}`);}
});
for(const [id,action] of [['bonusStart','start'],['bonusCorrect','correct'],['bonusWrong','wrong']])$(id).addEventListener('click',async()=>{
 const result=await emitAck('host:bonus:control',{action});if(!result.ok)toast(result.error);
});
let bonusPresentationTimer=null,bonusPresentationActive=false;
function clearBonusPresentationTimer(){clearTimeout(bonusPresentationTimer);bonusPresentationTimer=null;}
socket.on('projector:bonus:presentation',({show}={})=>{
 if(role!=='projector'||latest?.roundMode!=='bonus')return;
 const view=$('projectorView'),wasHidden=view.classList.contains('projector-bonus-hidden');
 clearBonusPresentationTimer();
 view.classList.remove('projector-bonus-entering','projector-bonus-exiting');
 if(show){
  view.classList.add('projector-bonus-hidden');
  bonusPresentationTimer=setTimeout(()=>{
   view.classList.remove('projector-bonus-hidden');void view.offsetWidth;
   view.classList.add('projector-bonus-entering');
   bonusPresentationTimer=setTimeout(()=>{view.classList.remove('projector-bonus-entering');bonusPresentationTimer=null;},800);
  },1000);
 }else if(!wasHidden){
  void view.offsetWidth;view.classList.add('projector-bonus-exiting');
  bonusPresentationTimer=setTimeout(()=>{view.classList.remove('projector-bonus-exiting');view.classList.add('projector-bonus-hidden');bonusPresentationTimer=null;},800);
 }else view.classList.add('projector-bonus-hidden');
});
let selectedBonusQuestion=null,openedBonusQuestionId=null;
function getBonusQuestionRows(){
 const rows=Array(20).fill(null),unmapped=[];
 databaseQuestions.filter(question=>question.round==='Câu hỏi phụ').forEach(question=>{
  const index=Number.isInteger(question.sourceRow)?question.sourceRow-1:-1;
  if(index>=0&&index<20&&!rows[index])rows[index]=question;
  else unmapped.push(question);
 });
 unmapped.forEach(question=>{const index=rows.findIndex(item=>!item);if(index>=0)rows[index]=question;});
 return rows;
}
$('hostView').querySelectorAll('[data-bonus-question]').forEach(button=>{
 button.setAttribute('aria-pressed','false');
 button.addEventListener('click',async()=>{
  selectedBonusQuestion=Number(button.dataset.bonusQuestion)-1;
  $('hostView').querySelectorAll('[data-bonus-question]').forEach(item=>{
   const selected=Number(item.dataset.bonusQuestion)-1===selectedBonusQuestion;
   item.classList.toggle('is-selected',selected);item.setAttribute('aria-pressed',String(selected));
  });
  const result=await emitAck('host:bonus:select');if(!result.ok)toast(result.error);
 });
});
$('bonusOpenQuestion').addEventListener('click',async()=>{
 if(latest?.roundMode!=='bonus')return;
 if(selectedBonusQuestion===null)return toast('Hãy chọn một câu hỏi phụ.');
 const question=getBonusQuestionRows()[selectedBonusQuestion];
 if(!question?.prompt?.trim())return toast(`Chưa có câu hỏi phụ ${selectedBonusQuestion+1} trong Database.`);
 const previousId=openedBonusQuestionId;
 openedBonusQuestionId=question.id;
 const result=await emitAck('host:question',{question:question.prompt,resetBuzzer:true});
 if(!result.ok){openedBonusQuestionId=previousId;syncHostOpeningAnswer(latest);return toast(result.error);}
 $('hostQuestionInput').value=question.prompt;
 syncHostOpeningAnswer(latest);
 const audioResult=await emitAck('host:opening:audio',{type:'speedQuestionOpen'});
 if(!audioResult.ok)toast(audioResult.error);
});
const speedAnswerButtons=Array.from({length:4},(_,index)=>$(`openAnsTT${index+1}`));
for(const [index,control] of speedAnswerButtons.entries())control.addEventListener('click',async()=>{
 if(!socket.connected||hostConnectionId!==socket.id)return toast('Đang kết nối lại vào phòng Host.');
 if(!confirm(`Bạn có muốn hiện đáp án Tăng tốc ${index+1} không?`))return;
 const reveal=$('revealLatestAnswers');
 const questionId=latest?.speedQuestion?.id;
 const controls=[...speedAnswerButtons,reveal];
 controls.forEach(button=>{button.disabled=true;});
 try{
  const result=await socket.timeout(22000).emitWithAck('host:speed:answer-media',{index});
  if(!result.ok)return toast(result.error);
  if(latest?.roundMode!=='speed'||latest.speedQuestion?.id!==questionId)return;
  const resumeSilently=reveal.dataset.projectorOpen==='true'||reveal.dataset.resumeSilently==='true';
  resetAnswerRevealControl();
  if(resumeSilently)reveal.dataset.resumeSilently='true';
  if(result.warning)toast(result.warning);
 }catch{
  toast('Không nhận được xác nhận hiển thị ảnh đáp án.');
 }finally{
  controls.forEach(button=>{button.disabled=false;});
 }
});
let projectorSpeedAnswerUrl=null;
let projectorSpeedAnswerGeneration=0;
let projectorSpeedAnswersSuspended=false;
function hideProjectorSpeedAnswer(){
 projectorSpeedAnswerGeneration++;
 $('projectorView').querySelector('.projector-speed-answer-overlay')?.remove();
 if(projectorSpeedAnswerUrl){URL.revokeObjectURL(projectorSpeedAnswerUrl);projectorSpeedAnswerUrl=null;}
}
socket.on('projector:speed:answer-media',async(media,ack=()=>{})=>{
 if(role!=='projector'||latest?.roundMode!=='speed'||!media?.type?.startsWith('image/')||!media.data)return ack({ok:false});
 const generation=++projectorSpeedAnswerGeneration;
 const url=URL.createObjectURL(new Blob([media.data],{type:media.type}));
 const image=document.createElement('img');
 image.className='projector-speed-answer-overlay';image.alt=media.name||'Đáp án Tăng tốc';image.src=url;
 try{
  await image.decode();
 }catch{
  URL.revokeObjectURL(url);
  return ack({ok:false,error:'Máy chiếu không mở được tệp ảnh đáp án.'});
 }
 if(generation!==projectorSpeedAnswerGeneration||latest?.roundMode!=='speed'||displayNow()>=media.expiresAt){
  URL.revokeObjectURL(url);
  return ack({ok:false});
 }
 if($('projectorVideoOverlay').open){
  URL.revokeObjectURL(url);
  return ack({ok:false,error:'Hãy đóng cửa sổ media trên máy chiếu trước khi mở ảnh đáp án.'});
 }
 hideProjectorSpeedAnswer();
 projectorSpeedAnswerUrl=url;
 $('projectorPlayerQuestionMedia').parentElement.append(image);
 renderPlayerQuestion(latest);
 const answers=$('answerRevealDialog');
 if(answers.open){
  projectorSpeedAnswersSuspended=true;
  answers.close();
  document.body.classList.remove('projector-answer-reveal');
 }
 ack({ok:true});
});
function updateHostRoundButtons(round){
 $('hostView').querySelectorAll('[data-host-round]').forEach(button=>{
  const active=button.dataset.hostRound===round;
  button.classList.toggle('is-active',active);
  button.setAttribute('aria-pressed',String(active));
 });
 $('hostView').querySelector('.opening-question-layout').classList.toggle('hidden',round!=='opening');
 $('hostView').querySelector('.finish-round-layout').classList.toggle('hidden',round!=='finish');
 $('hostIntroLayout').classList.toggle('hidden',round!=='intro');
 $('hostView').querySelector('.host-speed-layout').classList.toggle('hidden',round!=='speed');
 $('hostView').querySelector('.host-bonus-layout').classList.toggle('hidden',round!=='bonus');
 $('hostObstacleReveal').classList.toggle('hidden',round!=='obstacle');
 $('hostView').querySelector('.host-future-panel').classList.toggle('finish-round-active',round==='finish');
}
function syncHostObstacleMode(){
 const started=Boolean(latest?.obstacleStarted);
 const pictureOpen=Boolean(latest?.obstaclePictureOpen);
 $('hostObstacleReveal').querySelectorAll('button').forEach(button=>button.disabled=button.id!=='hostObstacleStart'&&!started);
 $('hostObstacleOpenPicture').classList.toggle('is-picture-open',pictureOpen);
 $('hostObstacleOpenPicture').setAttribute('aria-pressed',String(pictureOpen));
 document.querySelectorAll('[data-obstacle-tile],[data-obstacle-reveal]').forEach(button=>button.disabled=!started||!pictureOpen);
 $('hostObstacleRevealAll').disabled=!started||!pictureOpen;
 document.querySelectorAll('[data-obstacle-row-reveal]').forEach(button=>button.disabled=!started||pictureOpen);
}
function fitHostRoundLabels(){
 const panel=$('hostRoundPanel');
 panel.querySelectorAll('button:not(.obstacle-mask),#hostObstacleCnvLabel,.finish-allow-option,.host-speed-layout p').forEach(label=>{
  if(!label.clientWidth||!label.clientHeight)return;
  label.style.removeProperty('font-size');
  if(label.scrollWidth<=label.clientWidth&&label.scrollHeight<=label.clientHeight)return;
  let low=.1,high=parseFloat(getComputedStyle(label).fontSize);
  for(let i=0;i<18;i++){
   const size=(low+high)/2;label.style.fontSize=size+'px';
   if(label.scrollWidth<=label.clientWidth&&label.scrollHeight<=label.clientHeight)low=size;else high=size;
  }
  label.style.fontSize=low+'px';
 });
}
let hostRoundFitFrame=0;
function scheduleHostRoundLabelFit(){
 if(hostRoundFitFrame)return;
 hostRoundFitFrame=requestAnimationFrame(()=>{
  hostRoundFitFrame=0;
  fitHostRoundLabels();
 });
}
const hostRoundLabelObserver=new ResizeObserver(scheduleHostRoundLabelFit);
for(const layout of $('hostRoundPanel').children)hostRoundLabelObserver.observe(layout);
const hostRoundTextObserver=new MutationObserver(scheduleHostRoundLabelFit);
hostRoundTextObserver.observe($('hostRoundPanel'),{childList:true,characterData:true,subtree:true});
window.addEventListener('resize',scheduleHostRoundLabelFit);
function renderHostObstacleBoard(){
 const cnv=String(obstacleCourse.fullAnswer||'').trim();
 $('hostObstacleCnvLabel').textContent=`CNV có ${obstacleCharacterCount(cnv)} ký tự (${cnv||'—'})`;
 const picture=$('hostObstaclePicture');if(!picture)return;picture.replaceChildren();
 if(hostObstacleMediaObjectUrl){URL.revokeObjectURL(hostObstacleMediaObjectUrl);hostObstacleMediaObjectUrl=null;}
 if(activeRoundMedia?.data){
  hostObstacleMediaObjectUrl=URL.createObjectURL(new Blob([activeRoundMedia.data],{type:activeRoundMedia.type}));
  const media=document.createElement(activeRoundMedia.type.startsWith('video/')?'video':'img');media.src=hostObstacleMediaObjectUrl;media.alt=activeRoundMedia.name||'Ảnh Vượt chướng ngại vật';
  if(media instanceof HTMLVideoElement){media.muted=true;media.loop=true;media.autoplay=true;media.playsInline=true;media.play().catch(()=>{});}
  picture.append(media);
 }else{const empty=document.createElement('span');empty.textContent='Chưa có ảnh VCNV';picture.append(empty);}
 const tiles=[
  {id:'1',shape:'obstacle-mask-top-left',position:'top-left'},
  {id:'2',shape:'obstacle-mask-top-right',position:'top-right'},
  {id:'3',shape:'obstacle-mask-bottom-right',position:'bottom-right'},
  {id:'4',shape:'obstacle-mask-bottom-left',position:'bottom-left'},
  {id:'5',shape:'obstacle-mask-center',position:'center'}
 ];
 for(const tile of tiles){if(hostObstacleRevealed.has(tile.id))continue;const button=document.createElement('button');button.type='button';button.className=`obstacle-mask ${tile.shape}`;button.dataset.obstacleTile=tile.id;button.setAttribute('aria-label',`Mở phần ảnh ${tile.id}`);const label=document.createElement('span');label.className=`obstacle-mask-label ${tile.position}`;label.textContent=tile.id;button.append(label);picture.append(button);}
 syncHostObstacleMode();
 document.querySelectorAll('[data-obstacle-reveal]').forEach(button=>button.classList.toggle('is-revealed',hostObstacleRevealed.has(button.dataset.obstacleReveal)));
 document.querySelectorAll('[data-obstacle-judge]').forEach(button=>{const row=button.dataset.obstacleJudge,active=hostObstacleVerdicts[row]===button.dataset.verdict;button.classList.toggle('is-active',active);button.classList.toggle('is-incorrect',active&&button.dataset.verdict==='S');button.setAttribute('aria-pressed',String(active));button.setAttribute('aria-label',`HN ${row}: ${button.dataset.verdict==='Đ'?'Đúng':'Sai'}`);});
 document.querySelectorAll('[data-obstacle-row-reveal]').forEach(button=>{const row=Number(button.dataset.obstacleRowReveal),answer=row===5?obstacleCourse.keyword:obstacleCourse.rows[row-1]?.answer||'',displayAnswer=splitGraphemes(answer).join('').trim().toLocaleUpperCase(),active=row===hostObstacleRowSelected;button.textContent=`${row} (${obstacleCharacterCount(answer)}) (${displayAnswer||'—'})`;button.title=button.textContent;button.setAttribute('aria-label',`HN ${row}, ${obstacleCharacterCount(answer)} ký tự: ${displayAnswer||'chưa có đáp án'}`);button.classList.toggle('is-active',active);button.setAttribute('aria-pressed',String(active));});
}
function refreshFinishControls(state){
 const select=$('finishPlayerSelect'),selected=select.value;
 const options=[['','Không chọn thí sinh'],...(state?.players||[]).map(player=>[player.id,`${player.name} · ${player.team}`])];
 if(select.options.length!==options.length||options.some(([value,label],index)=>select.options[index]?.value!==value||select.options[index]?.textContent!==label)){
  select.replaceChildren(...options.map(([value,label])=>{const option=document.createElement('option');option.value=value;option.textContent=label;return option;}));
 }
 select.value=options.some(([value])=>value===selected)?selected:'';
 $('startFinishRound').disabled=!select.value;
 refreshFinishCommitButton();
}
function getFinishQuestionPoints(){
 const count=$('finishAllowFortyQuestionFour').checked?4:3;
 return Array.from({length:count},(_,index)=>{
  const number=index+1;
  const selected=$('hostView').querySelector(`input[name="finish-question-${number}"]:checked`);
  return selected?Number(selected.value):null;
 });
}
function refreshFinishCommitButton(){
 const extended=$('finishAllowFortyQuestionFour').checked;
 const choices=$('hostView').querySelectorAll('.finish-question-choice-grid input[type="radio"]');
 for(const input of choices){
  if(!extended&&(input.value==='40'||input.name==='finish-question-4'))input.checked=false;
 }
 const points=getFinishQuestionPoints();
 const limits={20:3,30:3,40:1};
 const counts={20:0,30:0,40:0};
 for(const value of points)if(value!==null)counts[value]++;
 for(const input of choices){
  const unavailable=!extended&&(input.value==='40'||input.name==='finish-question-4');
  input.disabled=unavailable||(!input.checked&&counts[input.value]>=limits[input.value]);
 }
 $('waitFinishRound').disabled=!$('finishRoundSelect').value||!$('finishPlayerSelect').value||
  points.includes(null)||points.some(value=>counts[value]>limits[value]);
}
function resetFinishQuestionSelection(){
 document.querySelectorAll('.finish-question-choice-grid input[type="radio"]').forEach(input=>{input.checked=false;});
 $('finishRoundSelect').value='';
 $('finishPlayerSelect').value='';
 $('startFinishRound').disabled=true;
 refreshFinishCommitButton();
}
function updateFinishQuestionNavigation(state){
 const count=state?.finishQuestionCount||0,index=state?.finishQuestionIndex;
 $('nextFinishQuestion').disabled=!count||(Number.isInteger(index)&&index>=count-1);
 $('previousFinishQuestion').disabled=!count||!Number.isInteger(index)||index<=0;
}
function renderSpeedQuestionSelect(){
 const select=$('speedQuestionSelect');
 const selected=select.value;
 const options=[['','Chọn câu tăng tốc']];
 speedQuestionSlots.forEach((slot,index)=>{
  if(slot.media)options.push([String(index),`Tăng tốc ${index+1}${slot.prompt?`: ${slot.prompt}`:''}`]);
 });
 select.replaceChildren(...options.map(([value,label])=>{
  const option=document.createElement('option');option.value=value;option.textContent=label;return option;
 }));
 select.value=options.some(([value])=>value===selected)?selected:'';
}
$('speedQuestionSelect').addEventListener('change',async()=>{
 activeSpeedQuestionSlot=null;
 setHostAnswerNote('');
 if(latest?.roundMode!=='speed')return;
 const result=await emitAck('host:round-mode',{round:'speed'});
 if(!result.ok)toast(result.error);
});
function setMediaDatabaseMode(enabled){$('hostDatabase').classList.toggle('media-only',enabled);$('introMediaSlots').classList.toggle('hidden',!enabled);$('databaseViewTitle').textContent=enabled?'MEDIADATABASE':'DATABASE CÂU HỎI';$('databaseViewDescription').textContent=enabled?'Các media được lưu trong phòng thi.':'Ngân hàng câu hỏi riêng của phòng này; dữ liệu chỉ tồn tại trong phiên chạy máy chủ.';$('speedQuestionSlots').querySelectorAll('.database-speed-card h2').forEach((heading,index)=>{heading.textContent=enabled?`Media ${index+1}`:`Tăng tốc ${index+1}`;});}
const projectorGradientPicker=$('projectorGradientPicker');
const defaultProjectorQuestionGradient='peach-blossom';
function syncProjectorGradientPicker(state){
 const gradient=state?.projectorQuestionGradient??defaultProjectorQuestionGradient;
 projectorGradientPicker.querySelectorAll('input').forEach(input=>{input.checked=input.value===gradient;});
}
projectorGradientPicker.addEventListener('change',async event=>{
 projectorGradientPicker.disabled=true;
 try{
  const result=await emitAck('host:projector:question-gradient',{gradient:event.target.value});
  if(!result.ok){syncProjectorGradientPicker(latest);toast(result.error);}
 }finally{
  projectorGradientPicker.disabled=false;
 }
});
openDatabase.onclick=()=>{projectorGradientPicker.classList.add('hidden');setMediaDatabaseMode(false);show('hostDatabase');loadDatabase();};
$('openMedia').onclick=()=>{syncProjectorGradientPicker(latest);projectorGradientPicker.classList.remove('hidden');setMediaDatabaseMode(true);show('hostDatabase');loadDatabase();};
closeDatabase.onclick=()=>{projectorGradientPicker.classList.add('hidden');setMediaDatabaseMode(false);show('hostView');};
$('clearDatabase').onclick=async()=>{
 if(!confirm('Xóa toàn bộ nội dung và đáp án trong các bảng Khởi động, Vượt chướng ngại vật, Tăng tốc, Về đích và Câu hỏi phụ của phòng này?'))return;
 $('clearDatabase').disabled=true;
 try{
  const result=await emitAck('host:database:clear');
  if(!result.ok)return toast(result.error);
  await loadDatabase();
  toast('Đã xóa toàn bộ nội dung và đáp án trong tất cả các bảng Database.');
 }finally{$('clearDatabase').disabled=false;}
};
$('importWorkbook').onclick=async()=>{
 const file=$('databaseFile').files[0];
 if(!file)return toast('Hãy chọn file Excel .xlsx trước.');
 try{
  const workbookData=await window.parseOlympiaWorkbook(file);
  const questionCount=workbookData.questions.filter(item=>item.round!=='Câu hỏi phụ').length,speedCount=workbookData.speedQuestions?.filter(item=>item.prompt||item.answer).length||0;
  const bonusCount=workbookData.questions.filter(item=>item.round==='Câu hỏi phụ').length;
  const bonusAction=workbookData.bonusSheetIncluded?`cập nhật bảng CÂU HỎI PHỤ (${bonusCount} câu từ sheet CHP)`:'giữ nguyên bảng CÂU HỎI PHỤ (không có sheet CHP)';
  const speedAction=workbookData.speedQuestions?'cập nhật 4 ô Tăng tốc':'giữ nguyên 4 ô Tăng tốc (không có sheet “Tăng tốc B”)';
  const obstacleCount=workbookData.obstacleCourse?.rows.filter(item=>item.answer||item.question).length||0;
  const obstacleAction=workbookData.obstacleCourse?'cập nhật bảng Vượt chướng ngại vật':'giữ nguyên bảng Vượt chướng ngại vật (không có sheet “VCNV”)';
  const finishCount=workbookData.finishRounds?.flat().filter(item=>item.question||item.answer).length||0;
  const finishAction=workbookData.finishSheetIncluded?`cập nhật 4 bảng Về đích (${finishCount} dòng có nội dung)`:'giữ nguyên 4 bảng Về đích (không có sheet “Về đích”)';
  const openingAction=(workbookData.openingSheetIncluded?'thay thế toàn bộ câu hỏi trong 5 bảng Khởi Động':'giữ nguyên 5 bảng Khởi Động (không có sheet “Khởi động”)')+`, ${bonusAction}`;
  if(!confirm(`Tìm thấy ${questionCount} câu Khởi Động, ${speedCount} câu Tăng tốc, ${obstacleCount} hàng ngang Vượt chướng ngại vật và ${finishCount} dòng Về đích. ${openingAction}, ${speedAction}, ${obstacleAction}, ${finishAction}?`))return;
  const result=await emitAck('host:database:import-document',workbookData);
  if(!result.ok)return toast(result.error);
  databaseQuestions=result.questions;
  if(result.speedQuestions){speedQuestionSlots=result.speedQuestions;renderSpeedQuestionSlots();}
  if(result.obstacleCourse){obstacleCourse=result.obstacleCourse;renderObstacleCourse();}
  if(result.finishRounds){finishRounds=result.finishRounds;renderFinishRounds();}
  renderSpeedQuestionSelect();
  renderDatabase();refreshSpotlightControls(latest);syncHostOpeningAnswer(latest);
  $('databaseFile').value='';
  const openingResult=workbookData.openingSheetIncluded?`đã thay thế bằng ${result.imported} câu Khởi Động`:'đã giữ nguyên 5 bảng Khởi Động';
  toast(`${openingResult}; ${workbookData.speedQuestions?'đã cập nhật 4 câu Tăng tốc':'giữ nguyên câu Tăng tốc'}; ${workbookData.obstacleCourse?'đã cập nhật bảng Vượt chướng ngại vật':'giữ nguyên bảng Vượt chướng ngại vật'}; ${workbookData.finishSheetIncluded?'đã cập nhật 4 bảng Về đích.':'giữ nguyên 4 bảng Về đích.'}`);
 }catch(error){toast(`Không thể nhập file Excel: ${error.message}`);}
};
function introMediaLimitMb(slot){return slot===4||slot===7?20:10;}
function createYouTubePlayer(videoId){
 const iframe=document.createElement('iframe');
 iframe.src=`https://www.youtube.com/embed/${videoId}?autoplay=1&playsinline=1&controls=0&fs=0`;
 iframe.title='Video YouTube';
 iframe.allow='autoplay; encrypted-media';
 iframe.referrerPolicy='strict-origin-when-cross-origin';
 return iframe;
}
function renderDatabaseMediaPreview(preview,{media,placeholder,loadMedia,file}){
 const previousSource=preview.firstElementChild?.getAttribute('src');
 if(previousSource?.startsWith('blob:'))URL.revokeObjectURL(previousSource);
 if(!media){
  const label=document.createElement('span');
  label.textContent=placeholder;
  preview.replaceChildren(label);
  return;
 }
 const showMedia=(item,localFile)=>{
  if(item.youtubeId){preview.replaceChildren(createYouTubePlayer(item.youtubeId));return;}
  const isVideo=item.type.startsWith('video/');
  const element=document.createElement(isVideo?'video':'img');
  if(isVideo){element.controls=true;element.preload='metadata';element.playsInline=true;}
  else element.alt=item.name;
  const blob=localFile||new Blob([item.data],{type:item.type});
  element.src=URL.createObjectURL(blob);
  preview.replaceChildren(element);
 };
 if(file){showMedia(media,file);return;}

 const button=document.createElement('button');
 button.type='button';
 button.className='secondary';
 const label=media.youtubeId?'Xem trước YouTube':'Xem trước';
 button.textContent=label;
 button.onclick=async()=>{
  if(button.disabled)return;
  button.disabled=true;
  button.textContent='Đang tải…';
  try{
   if(media.youtubeId){showMedia(media);return;}
   const result=await loadMedia();
   if(preview.firstElementChild!==button)return;
   if(!result.ok){toast(result.error);return;}
   showMedia(result.media);
  }catch(error){
   if(preview.firstElementChild===button)toast(`Không thể tải media: ${error.message}`);
  }finally{
   button.disabled=false;
   button.textContent=label;
  }
 };
 preview.replaceChildren(button);
}
function renderIntroMediaSlots(onlySlot,file){
 introMediaSlots.forEach((media,index)=>{
  if(onlySlot!==undefined&&index!==onlySlot)return;
  const card=$('hostDatabase').querySelector(`[data-intro-media-slot="${index}"]`),preview=card.querySelector('.database-intro-media-preview');
  card.querySelector('.database-intro-media-name').textContent=media?media.name:`Tối đa ${introMediaLimitMb(index)} MB`;
  card.querySelector('.database-intro-media-button').textContent=media?'XÓA MEDIA':'CHỌN MEDIA';
  const youtubeInput=card.querySelector('.database-youtube-url');
  if(youtubeInput)youtubeInput.value=media?.youtubeId?`https://www.youtube.com/watch?v=${media.youtubeId}`:'';
  renderDatabaseMediaPreview(preview,{
   media,placeholder:card.querySelector('h2').textContent,file,
   loadMedia:()=>emitAck('host:database:intro-media:get',{slot:index})
  });
 });
}
$('hostDatabase').querySelectorAll('.database-intro-media-card').forEach(card=>{
 const slot=Number(card.dataset.introMediaSlot),button=card.querySelector('.database-intro-media-button'),fileInput=card.querySelector('.database-intro-media-file');
 if(slot<12){
  const form=document.createElement('form');
  form.className='database-youtube-form';
  form.innerHTML='<input class="database-youtube-url" type="url" inputmode="url" placeholder="Link YouTube" maxlength="2048" required><button class="secondary" type="submit">LƯU LINK</button>';
  const input=form.querySelector('input'),save=form.querySelector('button');
  input.setAttribute('aria-label',`Link YouTube cho ${card.querySelector('h2').textContent}`);
  form.addEventListener('submit',async event=>{
   event.preventDefault();
   if(button.disabled)return;
   button.disabled=save.disabled=true;
   try{
    const result=await emitAck('host:database:intro-media:youtube',{slot,url:input.value.trim()});
    if(!result.ok)return toast(result.error);
    introMediaSlots[slot]=result.media;
    renderIntroMediaSlots(slot);
   }finally{button.disabled=save.disabled=false;}
  });
  card.querySelector('.database-intro-media-top').after(form);
 }
 button.addEventListener('click',async()=>{
  if(introMediaSlots[slot]){button.disabled=true;const result=await emitAck('host:database:intro-media:delete',{slot});button.disabled=false;if(!result.ok)return toast(result.error);introMediaSlots[slot]=null;renderIntroMediaSlots(slot);return;}
  fileInput.click();
 });
 fileInput.addEventListener('change',async()=>{
  const file=fileInput.files[0];if(!file)return;
  const maxMegabytes=introMediaLimitMb(slot);
  if(file.size>maxMegabytes*1024*1024){fileInput.value='';return toast(`File media không được vượt quá ${maxMegabytes} MB.`);}
  if(!/^(image|video)\//i.test(file.type)){fileInput.value='';return toast('Chỉ hỗ trợ file ảnh hoặc video.');}
  button.disabled=true;
  try{
   const result=await emitAck('host:database:intro-media:set',{slot,name:file.name,type:file.type,data:await file.arrayBuffer()});
   if(!result.ok)return toast(result.error);
   introMediaSlots[slot]=result.media;
   renderIntroMediaSlots(slot,file);
  }
  catch(error){toast(`Không thể tải media lên: ${error.message}`);}
  finally{button.disabled=false;fileInput.value='';}
 });
});
$('speedQuestionSlots').querySelectorAll('.database-speed-card').forEach(card=>{
 const slot=Number(card.dataset.speedSlot),prompt=card.querySelector('.database-speed-prompt'),answer=card.querySelector('.database-speed-answer'),button=card.querySelector('.database-speed-media-button'),fileInput=card.querySelector('.database-speed-file');
 const saveTextField=async(field,input)=>{
  const result=await emitAck('host:database:speed-question:update',{slot,[field]:input.value});
  if(!result.ok){toast(result.error);input.value=speedQuestionSlots[slot][field];}
  else speedQuestionSlots[slot][field]=input.value;
 };
 prompt.addEventListener('change',()=>saveTextField('prompt',prompt));
 answer.addEventListener('change',()=>saveTextField('answer',answer));
 button.addEventListener('click',async()=>{
  if(speedQuestionSlots[slot].media){
   button.disabled=true;
   const result=await emitAck('host:database:speed-media:delete',{slot});
   button.disabled=false;
   if(!result.ok)return toast(result.error);
   speedQuestionSlots[slot].media=null;
   renderSpeedMediaPreview(slot);
   toast(`Đã xóa media Tăng tốc ${slot+1}.`);
   return;
  }
  fileInput.click();
 });
 fileInput.addEventListener('change',async()=>{
  const file=fileInput.files[0];
  if(!file)return;
  if(file.size>10*1024*1024){fileInput.value='';return toast('File media không được vượt quá 10 MB.');}
  if(!/^(image|video)\//i.test(file.type)){fileInput.value='';return toast('Chỉ hỗ trợ file ảnh hoặc video.');}
  button.disabled=true;
  try{
   const result=await emitAck('host:database:speed-media:set',{slot,name:file.name,type:file.type,data:await file.arrayBuffer()});
   if(!result.ok)return toast(result.error);
   speedQuestionSlots[slot].media=result.media;
   renderSpeedMediaPreview(slot,file);
  }catch(error){toast(`Không thể tải media lên: ${error.message}`);}
  finally{button.disabled=false;fileInput.value='';}
 });
});
$('obstacleMediaButton').addEventListener('click',async()=>{
 if(obstacleCourse.media){
  $('obstacleMediaButton').disabled=true;
  const result=await emitAck('host:database:obstacle-media:delete');
  $('obstacleMediaButton').disabled=false;
  if(!result.ok)return toast(result.error);
  obstacleCourse.media=null;
  renderObstacleCourseMedia();
  return;
 }
 $('obstacleMediaFile').click();
});
$('obstacleMediaFile').addEventListener('change',async()=>{
 const file=$('obstacleMediaFile').files[0];
 if(!file)return;
 if(file.size>10*1024*1024){$('obstacleMediaFile').value='';return toast('File media không được vượt quá 10 MB.');}
 if(!/^(image|video)\//i.test(file.type)){$('obstacleMediaFile').value='';return toast('Chỉ hỗ trợ file ảnh hoặc video.');}
 $('obstacleMediaButton').disabled=true;
 try{
  const result=await emitAck('host:database:obstacle-media:set',{name:file.name,type:file.type,data:await file.arrayBuffer()});
  if(!result.ok)return toast(result.error);
  obstacleCourse.media=result.media;
  renderObstacleCourseMedia(file);
 }catch(error){toast(`Không thể tải media VCNV lên: ${error.message}`);}
 finally{$('obstacleMediaButton').disabled=false;$('obstacleMediaFile').value='';}
});
$('databaseObstacleCourse').querySelectorAll('[data-obstacle-row]').forEach(rowElement=>{
 const rowIndex=Number(rowElement.dataset.obstacleRow),cells=rowElement.querySelector('.obstacle-answer-grid');
 for(let cellIndex=0;cellIndex<15;cellIndex++){
  const input=document.createElement('input');
  input.type='text';input.maxLength=4;input.autocomplete='off';input.setAttribute('aria-label',`Đáp án hàng ngang ${rowIndex+1}, ô ${cellIndex+1}`);
  input.addEventListener('input',()=>{
   const graphemes=splitGraphemes(input.value);
   if(graphemes.length>1){
    cells.querySelectorAll('input').forEach((cell,index)=>{cell.value=graphemes[index]||'';});
   }
   updateObstacleLetterCount(rowElement);
  });
  input.addEventListener('keydown',event=>{
   if(event.key==='Backspace'&&!input.value&&cellIndex>0){cells.querySelectorAll('input')[cellIndex-1].focus();}
   else if(event.key.length===1&&cellIndex<14&&!event.ctrlKey&&!event.metaKey&&!event.altKey){setTimeout(()=>{if(input.value)cells.querySelectorAll('input')[cellIndex+1].focus();},0);}
  });
  input.addEventListener('change',()=>saveObstacleCourse({row:rowIndex,answer:readObstacleAnswer(rowElement),answerCells:readObstacleAnswerCells(rowElement)}));
  cells.append(input);
 }
 rowElement.querySelector('.obstacle-question').addEventListener('change',event=>saveObstacleCourse({row:rowIndex,question:event.currentTarget.value}));
});
$('databaseObstacleCourse').querySelector('.obstacle-keyword').addEventListener('change',event=>{
 updateObstacleKeywordCount();
 saveObstacleCourse({keyword:event.currentTarget.value});
});
$('databaseObstacleCourse').querySelector('.obstacle-keyword-question').addEventListener('change',event=>saveObstacleCourse({keywordQuestion:event.currentTarget.value}));
$('databaseObstacleCourse').querySelector('.obstacle-full-answer').addEventListener('input',updateObstacleFullAnswerCount);
$('databaseObstacleCourse').querySelector('.obstacle-full-answer').addEventListener('change',event=>saveObstacleCourse({fullAnswer:event.currentTarget.value}));
$('spotlightRound').addEventListener('change',saveSpotlightSelection);
$('spotlightPlayer').addEventListener('change',saveSpotlightSelection);
$('spotlightPlayer').addEventListener('change',()=>{
 openingStreakPlayerId=$('spotlightPlayer').value;
 openingCorrectStreak=0;
});
$('openingStreakBonus').addEventListener('change',()=>{
 if(!$('openingStreakBonus').checked)openingCorrectStreak=0;
});
$('openingAnswerCorrect').onclick=async()=>{
 const playerId=$('spotlightPlayer').value;
 if(!playerId)return toast('Hãy chọn thí sinh trước.');
 if(openingScorePending)return;
 if(openingStreakPlayerId!==playerId){openingStreakPlayerId=playerId;openingCorrectStreak=0;}
 const nextStreak=$('openingStreakBonus').checked?openingCorrectStreak+1:0;
 const bonus=nextStreak===5?20:0;
 openingScorePending=true;
 syncCorrectButtons();
 const commonRound=latest?.openingStartArmed&&latest.openingQuestionRound==='Lượt chung';
 const saved=await emitAck('host:opening:judge',{playerId,result:'correct',points:commonRound?10:10+bonus});
 openingScorePending=false;
 syncCorrectButtons();
 if(!saved.ok)return toast(saved.error);
 openingCorrectStreak=commonRound||bonus?0:nextStreak;
 if(bonus&&!commonRound)toast('Đúng 5 lần liên tiếp! Đã cộng thêm 20 điểm thưởng.');
};
$('openingAnswerIncorrect').onclick=async()=>{
 const playerId=$('spotlightPlayer').value;
 if(!playerId)return toast('Hãy chọn thí sinh trước.');
 const player=latest?.players.find(item=>item.id===playerId);
 if(!player)return toast('Không tìm thấy thí sinh đã chọn.');
 const result=await emitAck('host:opening:judge',{playerId,result:'wrong',preventNegativeScore:$('openingScoreFloor').checked});
 if(!result.ok)return toast(result.error);
 openingCorrectStreak=0;
 toast(result.pointsDeducted>0?`${player.name}: câu trả lời sai, bị trừ ${result.pointsDeducted} điểm.`:`${player.name}: câu trả lời sai, không bị trừ điểm.`);
};
$('openingStartSound').onclick=async()=>{const result=await emitAck('host:opening:audio',{type:'start'});if(!result.ok)return toast(result.error);$('hostQuestionInput').value='';};
$('openingEndSound').onclick=async()=>{
 activeSpeedQuestionSlot=null;
 const result=await emitAck('host:opening:audio',{type:'end'});
 if(!result.ok)return toast(result.error);
 $('hostQuestionInput').value='';
 setHostAnswerNote('');
 setOpeningNavigationEnabled(false);
 openingStreakPlayerId='';
 openingCorrectStreak=0;
};
let openingLaunchPending=false;
function syncOpeningLaunchButtons(state=latest){
 const hasRound=state?.roundMode==='opening'&&Boolean(state.spotlightRound)&&$('spotlightRound').value===state.spotlightRound;
 $('openingStartSound').disabled=!hasRound;
 $('openingEndSound').disabled=!hasRound;
 const disabled=openingLaunchPending||!hasRound||!state?.openingLaunchAvailable;
 $('startOpeningQuestions').disabled=disabled;
 $('startOpeningO27').disabled=disabled;
}
async function startOpeningRound(mode){
 if(openingLaunchPending||latest?.roundMode!=='opening'||!latest?.openingLaunchAvailable)return;
 activeSpeedQuestionSlot=null;
 const round=$('spotlightRound').value;
 if(!round)return toast('Hãy chọn lượt thi Khởi động trước.');
 openingLaunchPending=true;
 syncOpeningLaunchButtons();
 try{
  const result=await emitAck('host:opening:start',{round,mode,duration:$('duration').value});
  if(!result.ok)return toast(result.error);
  setHostAnswerNote(result.answer||'');
  setOpeningNavigationEnabled(true);
  if(mode==='standard'){const audioResult=await emitAck('host:opening:audio',{type:'opening'});if(!audioResult.ok)toast(audioResult.error);}
 }finally{
  openingLaunchPending=false;
  syncOpeningLaunchButtons();
 }
}
$('startOpeningQuestions').onclick=()=>startOpeningRound('standard');
$('startOpeningO27').onclick=()=>startOpeningRound('o27');
$('startFiveSecondTimer').onclick=async()=>{const result=await emitAck('host:opening:timer');if(!result.ok)toast(result.error);};
$('playBlankSound').onclick=async()=>{const result=await emitAck('host:opening:audio',{type:'blank'});if(!result.ok)toast(result.error);};
$('nextOpeningQuestion').onclick=()=>navigateOpeningQuestion('next');
$('previousOpeningQuestion').onclick=()=>navigateOpeningQuestion('previous');
$('waitFinishRound').onclick=async()=>{
 const result=await emitAck('host:finish:commit',{
  round:$('finishRoundSelect').value===''?null:Number($('finishRoundSelect').value),
  playerId:$('finishPlayerSelect').value,
  points:getFinishQuestionPoints(),
  allowFortyQuestionFour:$('finishAllowFortyQuestionFour').checked
 });
 if(!result.ok)return toast(result.error);
 clearTimeout(finishSelectionResetTimer);
 setHostAnswerNote('');
 toast(`Đã chốt ${result.count} câu. Nhấn NextQs để hiển thị câu đầu tiên.`);
};
$('nextFinishQuestion').onclick=()=>navigateFinishQuestion('next');
$('previousFinishQuestion').onclick=()=>navigateFinishQuestion('previous');
async function navigateFinishQuestion(direction){
 const result=await emitAck('host:finish:navigate',{direction});
 if(!result.ok)return toast(result.error);
 setHostAnswerNote(result.answer||'');
}
$('endFinishRound').onclick=async()=>{
 const result=await emitAck('host:finish:end');
 if(!result.ok)return toast(result.error);
 $('hostQuestionInput').value='';
 clearTimeout(finishSelectionResetTimer);
 finishSelectionResetTimer=setTimeout(resetFinishQuestionSelection,2000);
 setHostAnswerNote('');
};
async function navigateOpeningQuestion(direction){
 const result=await emitAck('host:opening:navigate',{round:$('spotlightRound').value,direction,duration:$('duration').value});
 if(!result.ok)return toast(result.error);
 setHostAnswerNote(result.answer||'');
}
$('projectorFullscreen').onclick=async()=>{unlockProjectorAudio();try{if(!document.fullscreenElement)await document.documentElement.requestFullscreen();else await document.exitFullscreen();}catch(e){toast('Không thể bật toàn màn hình trên trình duyệt này.');}};
$('hostQuestionInput').addEventListener('keydown',async e=>{if(e.key!=='Enter'||e.shiftKey||e.isComposing)return;e.preventDefault();activeSpeedQuestionSlot=null;setHostAnswerNote('');const r=await emitAck('host:question',{question:$('hostQuestionInput').value,resetBuzzer:true});if(!r.ok)toast(r.error);});
$('openSpeedQuestion').onclick=async({currentTarget:button})=>{
 const selectedSlot=$('speedQuestionSelect').value;
 if(selectedSlot==='')return toast('Hãy chọn câu Tăng tốc có media.');
 const slotIndex=Number(selectedSlot),slot=speedQuestionSlots[slotIndex];
 if(!Number.isInteger(slotIndex)||!slot?.media)return toast('Hãy chọn câu Tăng tốc có media.');
 if(!slot.prompt?.trim())return toast(`Câu Tăng tốc ${slotIndex+1} chưa có nội dung câu hỏi.`);
 if(button.disabled||!socket.connected||hostConnectionId!==socket.id)return;
 button.disabled=true;
 try{
  const result=await socket.timeout(5000).emitWithAck('host:round-mode',{round:'speed',speedSlot:slotIndex,openMedia:true});
  if(!result.ok)return toast(result.error);
  activeSpeedQuestionSlot=slotIndex;
  setHostAnswerNote(slot.answer||'');
  selectedHostAnswerIds.clear();gradedHostAnswers.clear();resetAnswerRevealControl();
 }catch{
  toast('Không nhận được phản hồi khi mở câu hỏi Tăng tốc.');
 }finally{
  button.disabled=false;
 }
};
$('joinCode').addEventListener('input',async()=>{const code=$('joinCode').value.trim().toUpperCase();if(code.length<6)return;const r=await emitAck('room:peek',{code});if(r.ok)fillTeams(r.teams);});
// Team list is sent by the server through a lightweight public lookup event.
socket.on('room:teams',({teams})=>fillTeams(teams));
function savePlayerSession(session){
 playerSession=session;
 try{
  if(session)sessionStorage.setItem(playerSessionKey,JSON.stringify(session));
  else sessionStorage.removeItem(playerSessionKey);
 }catch{}
}
function showPlayerSession(result){
 const firstView=role!=='player';
 role='player';
 roomCode=result.state.code;
 myId=result.playerId;
 playerConnectionId=socket.id;
 $('playerRoomCode').textContent=roomCode;
 if(firstView)setPlayerScoreboardVisible(false);
 show('playerView');
 render(result.state);
 reportPlayerFocus();
}
function leavePlayerSession(code=''){
 savePlayerSession(null);
 playerPresentation=null;
 closeProjectorVideoOverlay();
 clearSpeedMedia();
 activeRoundMedia=null;
 role=null;roomCode=null;myId=null;latest=null;playerConnectionId=null;
 buzzPointerPress=null;
 buzzKeyboardPress=null;
 clearTimeout(reactionOpenTimer);reactionOpenTimer=null;
 reactionBuzzerTiming=null;reactionBuzzSubmission=null;
 $('joinCode').value=code;
 $('playerTeam').innerHTML='<option value="">Đợi tải danh sách đội…</option>';
 show('playerSetup');
 if(code)$('joinCode').dispatchEvent(new Event('input'));
}
socket.on('player:kicked',({resumedElsewhere}={})=>{
 if(role!=='player')return;
 leavePlayerSession();
 toast(resumedElsewhere?'Phiên thí sinh đã được mở ở một tab khác.':'Bạn đã bị mời khỏi phòng thi');
});
function fillTeams(teams){$('playerTeam').innerHTML='';(teams||['Đội 1','Đội 2']).forEach(t=>{const o=document.createElement('option');o.value=t;o.textContent=t;$('playerTeam').append(o);});}
$('joinRoom').onclick=async()=>{
 if(!socket.connected)return toast('Đang chờ kết nối máy chủ.');
 const r=await emitAck('player:join',{code:$('joinCode').value,name:$('playerName').value,team:$('playerTeam').value});
 if(!r.ok)return toast(r.error);
 savePlayerSession({code:r.state.code,playerId:r.playerId,resumeToken:r.resumeToken});
 showPlayerSession(r);
};
$('startRound').onclick=async()=>{const r=await emitAck('host:start',{duration:$('duration').value});if(!r.ok)toast(r.error);};
$('startRoundDelayed').onclick=async()=>{const r=await emitAck('host:start:delayed',{duration:$('duration').value});if(!r.ok)toast(r.error);};
$('lockRound').onclick=async()=>{const r=await emitAck('host:lock');if(!r.ok)toast(r.error);};$('resetRound').onclick=async()=>{const r=await emitAck('host:reset');if(!r.ok)toast(r.error);};
$('alwaysOpen').addEventListener('change',async()=>{const r=await emitAck('host:buzzer-mode',{alwaysOpen:$('alwaysOpen').checked});if(!r.ok){$('alwaysOpen').checked=!$('alwaysOpen').checked;toast(r.error);}});
$('reactionBuzzerEnabled').addEventListener('change',async event=>{
 const input=event.currentTarget;
 input.disabled=true;
 try{
  const result=await emitAck('host:reaction-buzzer-mode',{enabled:input.checked});
  if(!result.ok){input.checked=latest?.reactionBuzzerEnabled!==false;return toast(result.error);}
  input.checked=result.enabled;
  toast(`${result.enabled?'Đã bật':'Đã tắt'} tính chuông theo phản xạ. Áp dụng từ lần mở chuông tiếp theo.`);
 }finally{input.disabled=false;}
});
const independentPresets=$('hostView').querySelectorAll('[data-independent-seconds]');
let speedStartPending=false;
function renderHostSpeedReadiness(state){
 const isSpeed=state.roundMode==='speed';
 const question=state.speedQuestion,timer=state.independentTimer;
 const canStart=Boolean(question?.ready&&state.question&&!timer.running&&!speedStartPending&&hostConnectionId===socket.id);
 independentPresets.forEach(button=>{button.disabled=isSpeed&&(button.dataset.independentSeconds==='15'||!canStart);});
 $('independentStart').disabled=isSpeed&&(!canStart||!timer.startedAt||timer.remainingMs<=0);
 $('independentDuration').disabled=isSpeed;
 $('speedReadiness').classList.toggle('hidden',!isSpeed);
 if(!isSpeed)return;
 const devices=question?.devices||[];
 const readyCount=devices.filter(device=>device.status==='ready').length;
 const summary=question?(devices.length?`${readyCount}/${devices.length} thiết bị sẵn sàng`:'Chưa có thiết bị xem câu hỏi.'):'Mở câu hỏi để kiểm tra thiết bị.';
 const heading=$('speedReadinessSummary');
 if(heading.textContent!==summary)heading.textContent=summary;
 const labels={ready:'Sẵn sàng',loading:'Đang tải',error:'Lỗi tải',disconnected:'Mất kết nối'};
 $('speedReadinessDevices').replaceChildren(...devices.map(device=>{
  const row=document.createElement('li'),name=document.createElement('strong'),status=document.createElement('span');
  row.dataset.status=device.status;
  name.textContent=device.name;
  status.textContent=labels[device.status];
  row.append(name,status);
  return row;
 }));
}
async function startHostSpeedQuestion(seconds){
 if(!latest?.speedQuestion?.ready||speedStartPending||!socket.connected||hostConnectionId!==socket.id)return;
 speedStartPending=true;
 renderHostSpeedReadiness(latest);
 try{
  const result=await socket.timeout(5000).emitWithAck('host:speed:start',{id:latest.speedQuestion.id,seconds});
  if(!result.ok)toast(result.error);
 }catch{
  toast('Không nhận được phản hồi khi bắt đầu Tăng tốc.');
 }finally{
  speedStartPending=false;
  if(latest)renderHostSpeedReadiness(latest);
 }
}
$('independentStart').onclick=async()=>{if(latest?.roundMode==='speed')return startHostSpeedQuestion();let r;if(!latest?.independentTimer||Number($('independentDuration').value)!==latest.independentTimer.duration){r=await emitAck('host:independent:set',{duration:$('independentDuration').value});if(!r.ok)return toast(r.error);}r=await emitAck('host:independent:start');if(!r.ok)toast(r.error);};
independentPresets.forEach(button=>button.addEventListener('click',async()=>{
 const seconds=Number(button.dataset.independentSeconds);
 $('independentDuration').value=String(seconds);
 if(latest?.roundMode==='speed')return startHostSpeedQuestion(seconds);
 const configured=await emitAck('host:independent:set',{duration:seconds});
 if(!configured.ok)return toast(configured.error);
 if(seconds===15){
  const reset=await emitAck('host:independent:reset');
  if(!reset.ok)return toast(reset.error);
  selectedHostAnswerIds.clear();gradedHostAnswers.clear();resetAnswerRevealControl();
 }
 const started=await emitAck('host:independent:start');
 if(!started.ok)toast(started.error);
 else{
  const soundType={15:'vcnv15',20:'tt20',30:'tt30',40:'tt40'}[seconds];
  const soundResult=await emitAck('host:opening:audio',{type:soundType});
  if(!soundResult.ok)toast(soundResult.error);
 }
}));
$('independentPause').onclick=async()=>{const r=await emitAck('host:independent:pause');if(!r.ok)toast(r.error);};
$('independentReset').onclick=async()=>{const r=await emitAck('host:independent:reset');if(!r.ok)return toast(r.error);selectedHostAnswerIds.clear();gradedHostAnswers.clear();resetAnswerRevealControl();};
$('revealLatestAnswers').onclick=async()=>{
 const button=$('revealLatestAnswers');
 if(button.dataset.projectorOpen==='true'){
  const result=await emitAck('host:answer:hide');
  if(!result.ok)return toast(result.error);
  button.dataset.projectorOpen='false';
  button.textContent='HIỆN ĐÁP ÁN';
  button.classList.remove('is-answer-reveal-open');
  return;
 }
 if(latest?.roundMode!=='speed'||button.dataset.resumeSilently!=='true'){
  const soundType=latest?.roundMode==='obstacle'?'showAnswerVCNV':'showAnswerTT';
  const soundResult=await emitAck('host:opening:audio',{type:soundType});
  if(!soundResult.ok)return toast(soundResult.error);
 }
 const result=await emitAck('host:answer:reveal');
 if(!result.ok)return toast(result.error);
 delete button.dataset.resumeSilently;
 button.dataset.projectorOpen='true';
 button.textContent='ĐÓNG ĐÁP ÁN';
 button.classList.add('is-answer-reveal-open');
 toast(result.count?`Đã hiện đáp án mới nhất cho ${result.count} thí sinh.`:'Chưa có thí sinh gửi câu trả lời.');
};
let playerAnswerRevealTimeout=null;
function schedulePlayerAnswerRevealClose(){
 clearTimeout(playerAnswerRevealTimeout);
 playerAnswerRevealTimeout=null;
 if(role!=='player')return;
 playerAnswerRevealTimeout=setTimeout(()=>{
  playerAnswerRevealTimeout=null;
  if($('answerRevealDialog').open)$('answerRevealDialog').close();
 },10000);
}
$('answerRevealDialog').addEventListener('close',()=>{
 if(!$('answerRevealDialog').open)document.body.classList.remove('projector-answer-reveal');
 clearTimeout(playerAnswerRevealTimeout);
 playerAnswerRevealTimeout=null;
});
$('closeAnswerReveal').onclick=()=>$('answerRevealDialog').close();
function resetAnswerRevealControl(){const button=$('revealLatestAnswers');delete button.dataset.resumeSilently;button.dataset.projectorOpen='false';button.textContent='HIỆN ĐÁP ÁN';button.classList.remove('is-answer-reveal-open');}
function renderProjectorAnswers(answers){
 const sorted=answers.filter(item=>item&&typeof item.name==='string'&&typeof item.answer==='string'&&Number.isFinite(item.elapsedMs))
  .slice().sort((a,b)=>a.elapsedMs-b.elapsedMs||(a.submittedAt||0)-(b.submittedAt||0));
 const players=latest?scoreboardPlayers(latest):[];
 const alreadyGraded=latest?.answersGraded||sorted.some(item=>typeof item.gradedCorrect==='boolean');
 if(players.length<=4){
  const submittedIds=new Set(sorted.map(item=>item.id).filter(Boolean));
  for(const player of players){
   if(player.latestAnswer&&submittedIds.has(player.latestAnswer.id))continue;
   sorted.push({name:player.name,answer:'',elapsedMs:0});
  }
 }
 const list=$('revealedAnswers');list.replaceChildren();
 list.classList.toggle('skip-entrance',latest?.roundMode==='speed'&&projectorSpeedAnswersSuspended);
 projectorSpeedAnswersSuspended=false;
 const count=Math.max(4,sorted.length);
 list.style.setProperty('--answer-count',String(count));
 for(let index=0;index<count;index++){
  const item=sorted[index];
  const card=document.createElement('article');card.className='revealed-answer';
  card.style.setProperty('--answer-index',String(index));
  const name=document.createElement('div');name.className='revealed-answer-name';
  const content=document.createElement('div');content.className='revealed-answer-body';
  const answer=document.createElement('p');answer.className='revealed-answer-text';
  const time=document.createElement('time');time.className='revealed-answer-time';
  const unanswered=!item?.answer.trim();
  if(unanswered)card.dataset.unanswered='true';
  card.classList.toggle('incorrect',item?.gradedCorrect===false||Boolean(alreadyGraded&&unanswered));
  if(item){
   card.dataset.answerId=item.id||'';
   name.textContent=item.name;answer.textContent=item.answer;
   time.textContent=(Math.max(0,item.elapsedMs)/1000).toFixed(2).padStart(5,'0');
  }else card.classList.add('is-empty');
  content.append(answer,time);card.append(name,content);list.append(card);
 }
 document.body.classList.add('projector-answer-reveal');
 if(!$('answerRevealDialog').open)$('answerRevealDialog').showModal();
 requestAnimationFrame(fitRevealedAnswers);
}
function fitRevealedAnswers(){
 if(role!=='projector'||!$('answerRevealDialog').open)return;
 $('revealedAnswers').querySelectorAll('.revealed-answer-text,.revealed-answer-name').forEach(element=>{
  element.style.removeProperty('font-size');
  const base=parseFloat(getComputedStyle(element).fontSize);
  if(!element.clientWidth||!element.clientHeight)return;
  if(element.scrollWidth<=element.clientWidth&&element.scrollHeight<=element.clientHeight)return;
  let low=1,high=base;
  for(let i=0;i<18;i++){
   const size=(low+high)/2;element.style.fontSize=size+'px';
   if(element.scrollWidth<=element.clientWidth&&element.scrollHeight<=element.clientHeight)low=size;else high=size;
  }
  element.style.fontSize=low+'px';
 });
}
window.addEventListener('resize',()=>requestAnimationFrame(fitRevealedAnswers));
socket.on('player:answer:reveal',({answers}={})=>{if(!['player','projector'].includes(role)||!Array.isArray(answers))return;if(role==='projector'){renderProjectorAnswers(answers);return;}const list=$('revealedAnswers');list.replaceChildren();if(!answers.length){const empty=document.createElement('p');empty.className='revealed-answers-empty';empty.textContent='Chưa có thí sinh gửi câu trả lời.';list.append(empty);}else{answers.forEach(item=>{if(!item||typeof item.name!=='string'||typeof item.team!=='string'||typeof item.answer!=='string'||!Number.isFinite(item.elapsedMs))return;const entry=document.createElement('article');entry.className='revealed-answer';const heading=document.createElement('div');heading.className='revealed-answer-heading';const player=document.createElement('strong');player.textContent=`${item.name} · ${item.team}`;const time=document.createElement('time');time.textContent=formatElapsed(item.elapsedMs);heading.append(player,time);const answer=document.createElement('p');answer.textContent=item.answer;entry.append(heading,answer);list.append(entry);});} $('answerRevealDialog').showModal();if($('projectorVideoOverlay').open){$('projectorVideoOverlay').close();$('projectorVideoOverlay').showModal();}schedulePlayerAnswerRevealClose();});
socket.on('answers:graded',({grades}={})=>{if(role!=='projector'||!Array.isArray(grades))return;const cards=[...$('revealedAnswers').querySelectorAll('.revealed-answer')];cards.filter(card=>card.dataset.unanswered==='true').forEach(card=>card.classList.add('incorrect'));for(const grade of grades){const card=cards.find(item=>item.dataset.answerId===grade.answerId);if(card)card.classList.toggle('incorrect',grade.correct===false);}});
socket.on('projector:answer:hide',()=>{if(role!=='projector')return;projectorSpeedAnswersSuspended=false;document.body.classList.remove('projector-answer-reveal');if($('answerRevealDialog').open)$('answerRevealDialog').close();});
$('copyLink').onclick=async()=>{try{await navigator.clipboard.writeText(hostLink);toast('Đã sao chép link tham gia.');}catch(e){toast(hostLink);}};
$('copyProjectorLink').onclick=async({currentTarget:button})=>{
 const link=new URL(projectorPath,location.origin).href;
 try{await navigator.clipboard.writeText(link);}
 catch{
  const field=document.createElement('textarea');
  field.value=link;
  field.readOnly=true;
  field.style.cssText='position:fixed;top:0;left:0;opacity:0;';
  document.body.append(field);
  field.select();
  let copied=false;
  try{copied=document.execCommand('copy');}catch{}
  field.remove();
  button.focus();
  if(!copied){window.prompt('Sao chép link máy chiếu',link);return;}
 }
 toast('Đã sao chép link máy chiếu.');
};
$('copyMcLink').onclick=async()=>{
 const link=new URL('/',location.origin);
 link.searchParams.set('mc',roomCode);
 try{await navigator.clipboard.writeText(link.href);toast('Đã sao chép link MC.');}
 catch{toast(link.href);}
};
$('projectorVolume').addEventListener('input',()=>{
 const volume=Number($('projectorVolume').value)/100;
 setProjectorVolume(volume);
 socket.emit('host:projector:volume',{volume},result=>{
  if(result?.ok)return;
  toast(result?.error||'Không thể cập nhật âm lượng máy chiếu.');
  setProjectorVolume(latest?.projectorVolume??1);
 });
});
const buzzButton=$('buzzButton');
let buzzPointerPress=null,buzzKeyboardPress=null;
let reactionBuzzerTiming=null,reactionBuzzSubmission=null,reactionOpenTimer=null;
function syncPlayerBuzzer(previous=null){
 clearTimeout(reactionOpenTimer);reactionOpenTimer=null;
 if(role!=='player'||!latest)return;
 const me=latest.players.find(player=>player.id===myId);
 const windowId=latest.buzzerWindowId;
 if(windowId&&reactionBuzzerTiming?.windowId!==windowId)reactionBuzzerTiming=null;
 if(latest.roundMode==='obstacle'&&previous?.buzzerWindowId===windowId&&previous?.players.find(player=>player.id===myId)?.obstacleBuzzUsed&&!me?.obstacleBuzzUsed)reactionBuzzerTiming=null;
 const now=displayNow();
 const ready=canPlayerBuzz(now);
 if(ready&&latest.buzzerReactionMode&&!reactionBuzzerTiming){
  reactionBuzzerTiming={windowId,openedAt:performance.now()};
 }
 const pending=Boolean(me?.reactionBuzzPending||reactionBuzzSubmission?.windowId===windowId);
 const hasBuzzed=latest.buzzerAlwaysOpen?Boolean(me?.buzzedAt):latest.winnerId===myId;
 const pressed=pending||(latest.roundMode==='obstacle'?Boolean(me?.obstacleBuzzed):hasBuzzed);
 buzzButton.disabled=!ready;
 buzzButton.classList.toggle('ready',ready);
 buzzButton.classList.toggle('pressed',pressed);
 if(!latest.olympiaUi&&latest.roundMode==='obstacle'){
  const status=$('playerStatus');
  status.textContent=ready?'CHUÔNG ĐANG MỞ':pending?'ĐANG XÉT CHUÔNG':pressed?'ĐÃ BẤM CHUÔNG':latest.status==='waiting'?'ĐANG CHỜ':'ĐÃ KHÓA';
  status.className='status '+(ready?'live':pressed?'won':'');
 }
 if(playerConnected()&&windowId&&latest.buzzerOpensAt>now){
  reactionOpenTimer=setTimeout(()=>{syncPlayerBuzzer();updateTimer();},Math.max(1,Math.ceil(latest.buzzerOpensAt-now)));
 }
}
async function submitReactionBuzz(event){
 const windowId=latest?.buzzerWindowId;
 if(!latest?.buzzerReactionMode||!canPlayerBuzz()||reactionBuzzerTiming?.windowId!==windowId)return;
 const now=performance.now();
 const pressedAt=Number.isFinite(event.timeStamp)&&event.timeStamp>=0&&event.timeStamp<=now+1?event.timeStamp:now;
 if(pressedAt<reactionBuzzerTiming.openedAt)return;
 const reactionMs=Math.round((pressedAt-reactionBuzzerTiming.openedAt)*100)/100;
 const submission={windowId};reactionBuzzSubmission=submission;
 syncPlayerBuzzer();updateTimer();
 try{
  const result=await socket.timeout(5000).emitWithAck('player:buzz',{buzzerWindowId:windowId,reactionMs});
  if(reactionBuzzSubmission===submission&&!result?.ok)toast(result?.error||'Không nhận được phản hồi từ máy chủ.');
 }catch{
  if(reactionBuzzSubmission===submission&&playerConnected())toast('Không nhận được xác nhận bấm chuông.');
 }finally{
  if(reactionBuzzSubmission===submission){reactionBuzzSubmission=null;syncPlayerBuzzer();updateTimer();}
 }
}
document.addEventListener('pointerdown',event=>{
 if(role!=='player')return;
 const rect=buzzButton.getBoundingClientRect();
 if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)return;
 buzzPointerPress={pointerId:event.pointerId,windowId:canPlayerBuzz()?latest.buzzerWindowId:null};
 if(latest?.buzzerReactionMode&&event.isPrimary&&event.button===0&&buzzButton.contains(event.target))submitReactionBuzz(event);
},true);
document.addEventListener('pointerup',event=>{
 if(event.pointerId!==buzzPointerPress?.pointerId)return;
 const rect=buzzButton.getBoundingClientRect();
 if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)buzzPointerPress=null;
},true);
document.addEventListener('pointercancel',event=>{
 if(event.pointerId===buzzPointerPress?.pointerId)buzzPointerPress=null;
},true);
buzzButton.addEventListener('keydown',event=>{
 if(event.key!=='Enter'&&event.key!==' ')return;
 if(event.repeat){event.preventDefault();return;}
 buzzKeyboardPress={key:event.key,windowId:canPlayerBuzz()?latest.buzzerWindowId:null};
 if(latest?.buzzerReactionMode){event.preventDefault();submitReactionBuzz(event);}
});
document.addEventListener('keyup',event=>{
 const press=buzzKeyboardPress;
 if(press?.key!==event.key)return;
 // Space activates the button after keyup, so keep its window ID for that click.
 setTimeout(()=>{if(buzzKeyboardPress===press)buzzKeyboardPress=null;},0);
},true);
buzzButton.onclick=async event=>{
 let windowId=latest?.buzzerWindowId;
 if(event.detail>0)windowId=buzzPointerPress?.windowId;
 else if(buzzKeyboardPress)windowId=buzzKeyboardPress.windowId;
 buzzPointerPress=null;
 buzzKeyboardPress=null;
 if(latest?.buzzerReactionMode){
  if(event.detail===0&&windowId===latest.buzzerWindowId)submitReactionBuzz(event);
  return;
 }
 if(!windowId||!canPlayerBuzz()||windowId!==latest.buzzerWindowId)return;
 const result=await emitAck('player:buzz',{buzzerWindowId:windowId});
 if(!result.ok)toast(result.error);
};
$('answerForm').addEventListener('submit',async e=>{e.preventDefault();if($('answerForm').classList.contains('hidden'))return;if(!playerConnected())return toast('Đang kết nối lại vào phòng thi.');const input=$('answerInput');const answer=input.value.trim();if(!answer)return toast('Bạn chưa nhập câu trả lời.');$('submitAnswer').disabled=true;const r=await emitAck('player:answer',{answer});$('submitAnswer').disabled=Boolean(input.disabled)||!playerConnected();if(!r.ok)return toast(r.error);if(input.value.trim()===answer)input.value='';renderLastAnswer({answer,elapsedMs:r.elapsedMs});$('answerMessage').textContent=`Đã ghi nhận câu trả lời lúc ${formatElapsed(r.elapsedMs)}. Bạn có thể gửi tiếp.`;$('answerMessage').className='answer-confirm';if(!input.disabled)input.focus();});
$('answerInput').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();$('answerForm').requestSubmit();}});
function formatElapsed(ms){const m=Math.floor(ms/60000),s=Math.floor(ms%60000/1000),x=ms%1000;return `${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}.${String(x).padStart(3,'0')}`;}
function renderLastAnswer(submission){
 $('lastAnswerText').textContent=submission?.answer??'';
 $('lastAnswerTime').textContent=submission?`Đã gửi ở ${formatElapsed(submission.elapsedMs)}`:'';
}
let latestHostAnswers=[];
function updateGradeAnswersButton(){
 const canGrade=latestHostAnswers.length
  ? latestHostAnswers.some(answer=>typeof answer.gradedCorrect!=='boolean')
  : !latest?.answersGraded;
 $('gradeAnswers').disabled=!['obstacle','speed'].includes(latest?.roundMode)||!canGrade;
}
socket.on('answers:update',answers=>{if(!Array.isArray(answers)||answers.length===0){selectedHostAnswerIds.clear();gradedHostAnswers.clear();resetAnswerRevealControl();}renderAnswers(answers);});
socket.on('projector:volume',({volume}={})=>{setProjectorVolume(volume);if(latest&&Number.isFinite(volume))latest.projectorVolume=volume;});
function renderAnswers(answers=[]){const latestByPlayer=new Map();for(const answer of answers){const previous=latestByPlayer.get(answer.playerId);if(!previous||answer.submittedAt>=previous.submittedAt)latestByPlayer.set(answer.playerId,answer);}latestHostAnswers=[...latestByPlayer.values()].sort((a,b)=>a.elapsedMs-b.elapsedMs||a.submittedAt-b.submittedAt);$('answerCount').textContent=`${latestHostAnswers.length} thí sinh đã trả lời`;updateGradeAnswersButton();$('hostAnswers').replaceChildren();if(!latestHostAnswers.length){$('hostAnswers').innerHTML='<p class="muted">Chưa có câu trả lời.</p>';return;}for(const answer of latestHostAnswers){const card=document.createElement('article');card.className='answercard';card.dataset.answerId=answer.id;if(typeof answer.gradedCorrect==='boolean')gradedHostAnswers.set(answer.id,answer.gradedCorrect);const checkboxLabel=document.createElement('label');checkboxLabel.className='answer-select-label';const checkbox=document.createElement('input');checkbox.type='checkbox';checkbox.className='answer-select';checkbox.disabled=typeof answer.gradedCorrect==='boolean';checkbox.setAttribute('aria-label',`Chọn đáp án của ${answer.name}`);checkbox.checked=selectedHostAnswerIds.has(answer.id);checkbox.onchange=()=>{if(checkbox.checked)selectedHostAnswerIds.add(answer.id);else selectedHostAnswerIds.delete(answer.id);};checkboxLabel.append(checkbox);const top=document.createElement('div');top.className='answercardtop';const who=document.createElement('strong');who.textContent=`${answer.name} · ${answer.team}`;const time=document.createElement('time');time.textContent=formatElapsed(answer.elapsedMs);top.append(who,time);const body=document.createElement('p');body.textContent=answer.answer;card.append(checkboxLabel,top,body);if(gradedHostAnswers.has(answer.id)){const correct=gradedHostAnswers.get(answer.id),status=document.createElement('span');status.className=`answer-grade-status ${correct?'correct':'incorrect'}`;status.textContent=correct?`ĐÚNG (+${answer.pointsAwarded||0})`:'SAI';card.classList.add(correct?'answercard-correct':'answercard-incorrect');card.append(status);} $('hostAnswers').append(card);}}
function renderBuzzes(buzzes=[]){
 const mc=role==='mc';
 const list=$(mc?'mcBuzzes':'hostBuzzes');
 if(!list)return;
 $(mc?'mcBuzzCount':'buzzCount').textContent=`${buzzes.length} lượt`;
 list.replaceChildren();
 if(!buzzes.length){
  const empty=document.createElement('p');
  empty.className='muted';
  empty.textContent='Chưa có thí sinh bấm chuông.';
  list.append(empty);
  return;
 }
 const ordered=buzzes.some(buzz=>Number.isFinite(buzz.reactionMs))?buzzes:[...buzzes].sort((a,b)=>a.elapsedMs-b.elapsedMs);
 ordered.forEach((buzz,index)=>{
  const card=document.createElement('article');
  card.className='answercard';
  const top=document.createElement('div');
  top.className='answercardtop';
  const who=document.createElement('strong');
  who.textContent=`${index+1}. ${buzz.name} · ${buzz.team}`;
  const time=document.createElement('time');
  time.textContent=Number.isFinite(buzz.reactionMs)?`${(buzz.reactionMs/1000).toFixed(5)}s${buzz.reactionLate?' (ngoài 500ms)':''}`:formatElapsed(buzz.elapsedMs);
  top.append(who,time);
  card.append(top);
  list.append(card);
 });
}
function queueNewProjectorBuzzes(state,previous){if(role!=='projector'||!previous)return;if(state.roundMode==='bonus'){if(previous.roundMode==='bonus'){const oldBuzzIds=new Set((previous.buzzes||[]).map(buzz=>buzz.id));for(const buzz of state.buzzes||[])if(!oldBuzzIds.has(buzz.id))queueProjectorBuzz();}return;}if(state.roundMode==='obstacle'){if(previous.roundMode==='obstacle'){const oldBuzzIds=new Set((previous.buzzes||[]).map(buzz=>buzz.id));for(const buzz of state.buzzes||[])if(!oldBuzzIds.has(buzz.id))queueProjectorAudio('buzzCNV');}return;}if(state.buzzerAlwaysOpen&&!(previous.buzzes||[]).length&&(state.buzzes||[]).length)queueProjectorBuzz();else if(!state.buzzerAlwaysOpen&&!previous.buzzerAlwaysOpen&&state.winnerId&&state.winnerId!==previous.winnerId)queueProjectorBuzz();}
function renderProjectorObstacleBuzzes(state){const panel=$('projectorObstacleBuzzes'),buzzes=state.obstacleBuzzOrder||[];panel.replaceChildren();panel.classList.toggle('hidden',!buzzes.length);buzzes.forEach(buzz=>{const entry=document.createElement('div');entry.className='projector-obstacle-buzz-entry';entry.textContent=buzz.name;entry.title=buzz.name;panel.append(entry);});}
socket.on('projector:audio',({type}={})=>{if(role!=='projector')return;if(type==='stopAllSFX'){stopAllProjectorSfx();return;}if(type==='start')startProjectorOpeningEntrance();if(type==='end')startProjectorOpeningExit();if(type==='startVDCombined')showProjectorFinishStartGraphic();if(type==='showAnswerVCNV'&&latest?.roundMode==='obstacle')hideProjectorObstacleQuestion();if(['correct','wrong','start','end','opening','blank','vcnv15','tt20','tt30','tt40','speedQuestionOpen','showAnswerVCNV','showAnswerTT',...Object.keys(finishAudioFiles),...Object.keys(hostCueAudioFiles)].includes(type))queueProjectorAudio(type);});
socket.on('projector:finish:presentation',({action}={})=>{if(role!=='projector')return;if(action==='commit'){startProjectorFinishEntrance();scheduleProjectorFinishStartGraphicExit();}if(action==='end'){startProjectorFinishExit();hideProjectorFinishStartGraphic();}});
socket.on('projector:obstacle:answers',({rows,verdicts}={})=>{if(role!=='projector'||!Array.isArray(rows))return;projectorObstacleAnswerCells=Array.from({length:4},(_,row)=>Array.from({length:15},(_,cell)=>String(rows[row]?.[cell]||'')));projectorObstacleVerdicts=verdicts&&typeof verdicts==='object'?verdicts:{};if(latest?.roundMode==='obstacle')renderProjectorObstacle(latest);});
socket.on('projector:obstacle:verdict',({row,verdict}={})=>{if(role!=='projector'||!Number.isInteger(row))return;projectorObstacleVerdicts[row]=verdict;if(verdict==='S')hideProjectorObstacleQuestion();if(latest?.roundMode==='obstacle')renderProjectorObstacle(latest);});
socket.on('projector:obstacle:question-presentation',({action}={})=>{if(role==='projector'&&action==='show')scheduleProjectorObstacleQuestionEntrance();});
function renderBase(state){const previous=latest;if(!state)return;queueNewProjectorBuzzes(state,previous);latest=state;if(role==='host'&&$('finishNshv')){$('finishNshv').classList.toggle('finish-nshv-active',Boolean(state.finishNshv));$('finishNshv').setAttribute('aria-pressed',String(Boolean(state.finishNshv)));}if(Number.isFinite(state.projectorVolume))setProjectorVolume(state.projectorVolume);if(role==='projector')syncProjectorOpeningMusic(state);if(role==='host'&&!$('hostQuestionInput').matches(':focus'))$('hostQuestionInput').value=state.question||'';if(role==='projector'){syncProjectorObstacleQuestionPresentation(state,previous);renderProjector(state,previous);updateTimer();return;}const names={waiting:'ĐANG CHỜ',playing:'CHUÔNG ĐANG MỞ',won:'ĐÃ CÓ NGƯỜI BẤM',locked:'ĐÃ KHÓA',timeout:'HẾT THỜI GIAN'};const winner=state.players.find(p=>p.id===state.winnerId);
if(role==='host'){
 $('toggleRoomLock').setAttribute('aria-pressed',String(Boolean(state.playerJoinLocked)));
 $('hostStatus').textContent=state.reactionJudgingUntil?'ĐANG XÉT CHUÔNG':names[state.status]||state.status;
 $('hostStatus').className='status '+(state.status==='playing'?'live':state.status==='won'?'won':'');
 $('hostWinner').classList.toggle('hidden',!state.reactionJudgingUntil);$('hostWinner').textContent=state.reactionJudgingUntil?'Đang xét kết quả bấm chuông…':'';
 $('alwaysOpen').checked=Boolean(state.buzzerAlwaysOpen);$('reactionBuzzerEnabled').checked=state.reactionBuzzerEnabled!==false;
 $('hostBuzzHistoryDescription').textContent=state.buzzerReactionMode?'Thời gian phản xạ trên máy thí sinh; xét trong 500ms.':'Thứ tự theo thời điểm máy chủ nhận tín hiệu.';
 const players=scoreboardPlayers(state);$('playerCount').textContent=`${players.length} người`;renderHostPlayers(players,state.buzzerAlwaysOpen?fastestBuzzerId(state.buzzes):state.winnerId,state);renderBuzzes(state.buzzes||[]);$('startRoundDelayed').disabled=Boolean(state.buzzerCountdownDeadline);
}
 if(role==='player'){
  $('answerForm').classList.toggle('hidden',!['obstacle','speed'].includes(state.roundMode));
  buzzButton.classList.toggle('obstacle-buzz',state.roundMode==='obstacle');
  if(state.roundMode==='speed'){
   const timer=state.independentTimer;
   if(previous?.speedQuestion?.id!==state.speedQuestion?.id||(timer.running&&timer.startedAt!==previous?.independentTimer?.startedAt&&timer.deadline-timer.startedAt===timer.duration*1000))$('answerInput').value='';
  }else{
    const wasAnswering=Boolean(previous?.roundMode==='obstacle'&&previous.independentTimer?.running&&previous.independentTimer.remainingMs>0);
    const isAnswering=Boolean(state.roundMode==='obstacle'&&state.independentTimer?.running&&state.independentTimer.remainingMs>0);
    if(isAnswering&&!wasAnswering){$('answerInput').value='';setTimeout(()=>$('answerInput').focus(),0);}
    $('answerInput').disabled=!isAnswering;$('submitAnswer').disabled=!isAnswering;$('answerMessage').textContent=isAnswering?'Bạn có thể gửi nhiều câu trả lời cho đến khi hết giờ. Nhấn Enter để gửi nhanh (Shift + Enter để xuống dòng).':'Chờ Host bắt đầu hoặc tiếp tục thời gian trả lời...';$('answerMessage').className='muted';
  }
  $('playerStatus').textContent=names[state.status]||state.status;$('playerStatus').className='status '+(state.status==='playing'?'live':state.status==='won'?'won':'');const me=state.players.find(p=>p.id===myId);$('playerIdentity').textContent=me?.name||'';
  renderLastAnswer(me?.latestAnswer);
  syncPlayerBuzzer(previous);
  $('playerMessage').textContent=state.buzzerCountdownDeadline?'Chuông sẽ mở sau khi đếm ngược kết thúc.':state.buzzerAlwaysOpen&&state.status==='playing'?(me&&me.buzzedAt?'Bạn đã bấm chuông. Hãy chờ Host!':'Chuông luôn mở – mỗi thí sinh được bấm một lần!'):winner?(winner.id===myId?'Bạn đã bấm chuông đầu tiên!':`${winner.name} đã bấm chuông trước.`):state.status==='playing'?'Chuông đã mở – hãy bấm thật nhanh!':state.status==='timeout'?'Đã hết thời gian.':state.status==='locked'?'Chuông đã khóa. Ô trả lời hoạt động theo đồng hồ riêng.':'Chờ Host mở chuông…';$('playerScoreboard').innerHTML='';const fastestId=state.roundMode!=='bonus'&&state.buzzerAlwaysOpen?fastestBuzzerId(state.buzzes):state.winnerId;scoreboardPlayers(state).forEach(p=>$('playerScoreboard').append(scoreRow(p,false,p.id===fastestId)));
 }
updateTimer();updateIndependentTimer();}
const projectorMode=$('projectorMode');
projectorMode.addEventListener('change',()=>{
 if(role!=='projector'||!latest)return;
 syncProjectorBackground(latest);
 fitProjectorQuestion();
});
function syncProjectorBackground(state){
 const green=projectorMode.value==='green';
 const transparent=projectorMode.value==='transparent';
 const overlayEnabled=green||transparent;
 const obstacle=state.roundMode==='obstacle';
 const obstacleQuestion=obstacle&&Boolean(state.obstacleStarted&&state.obstacleGreenScreenQuestion);
 const overlayRound=['intro','opening','finish','bonus','summary'].includes(state.roundMode)
  ||(obstacle&&(!state.obstacleStarted||obstacleQuestion))
  ||(state.roundMode==='speed'&&!state.speedQuestionOpened);
 $('projectorControls').classList.toggle('projector-overlay-controls',overlayEnabled);
 document.body.classList.toggle('projector-green-screen',green&&overlayRound);
 document.body.classList.toggle('projector-obs-stream-screen',transparent&&overlayRound);
 $('projectorView').classList.toggle('projector-obstacle-overlay-question',overlayEnabled&&obstacleQuestion);
}
const olympiaRoundTitles={
 intro:'Giới thiệu',
 opening:'Khởi động',
 obstacle:'Vượt chướng ngại vật',
 speed:'Tăng tốc',
 finish:'Về đích',
 bonus:'Câu hỏi phụ',
 summary:'Tổng kết điểm'
};
function syncOlympiaUi(state){
 const active=role==='player'&&Boolean(state.olympiaUi);
 const title=$('playerRoundTitle');
 $('playerView').classList.toggle('player-olympia-ui',active);
 title.hidden=!active;
 if(active)title.textContent=olympiaRoundTitles[state.roundMode]??'';
}
function render(state){
 const questionChanged=state&&['roundMode','question','openingQuestionRound','openingQuestionIndex','finishQuestionIndex'].some(key=>state[key]!==latest?.[key]);
 if(state){
  if(role==='host'){
   syncProjectorGradientPicker(state);
   $('allVidInPlayers').setAttribute('aria-pressed',String(state.allVidInPlayers));
   $('soundInPlayers').setAttribute('aria-pressed',String(state.playerOverlaySound));
   $('olympiaUi').classList.toggle('is-active',Boolean(state.olympiaUi));
   $('olympiaUi').setAttribute('aria-pressed',String(Boolean(state.olympiaUi)));
  }
  syncOlympiaUi(state);
  if(role==='player'||role==='mc')$('playerView').dataset.buzzerStatus=state.status;
  if(role==='player'){
   const showWinner=state.roundMode==='opening'||state.roundMode==='finish';
   const winnerName=showWinner
    ? (state.buzzerAlwaysOpen ? state.buzzes?.[0]?.name : state.players.find(player=>player.id===state.winnerId)?.name)
    : '';
   const notice=$('playerBuzzWinner');
   const message=winnerName ? `Người chơi ${winnerName} đã giành được chuông!` : '';
   notice.classList.toggle('hidden',!message);
   if(notice.textContent!==message)notice.textContent=message;
  }
  if(role==='projector')syncProjectorBackground(state);
 }
 renderBase(state);
 if(!state)return;
 if(role==='projector'&&state.roundMode!=='intro'){
  hideProjectorIntroMedia();
  hideProjectorMcName();
  hideProjectorCredits();
 }
 if(role==='player')document.body.classList.toggle('player-opening-individual-spotlight',state.roundMode==='opening'&&Boolean(state.spotlightPlayerId)&&state.spotlightRound!=='Lượt chung');
 if(role==='projector'){
  const opening=state.roundMode==='opening',view=$('projectorView');
  const bonus=state.roundMode==='bonus';
  if(bonus&&!bonusPresentationActive){clearBonusPresentationTimer();view.classList.remove('projector-bonus-entering','projector-bonus-exiting');view.classList.add('projector-bonus-hidden');}
  else if(!bonus){clearBonusPresentationTimer();view.classList.remove('projector-bonus-hidden','projector-bonus-entering','projector-bonus-exiting');}
  bonusPresentationActive=bonus;
  if(opening&&!projectorOpeningPresentationActive){projectorOpeningPresentationActive=true;clearProjectorOpeningAnimationTimeout();view.classList.remove('projector-opening-entering','projector-opening-exiting');view.classList.add('projector-opening-hidden');}
  else if(!opening){projectorOpeningPresentationActive=false;clearProjectorOpeningAnimationTimeout();view.classList.remove('projector-opening-hidden','projector-opening-entering','projector-opening-exiting');}
  const finish=state.roundMode==='finish';
  if(finish&&!projectorFinishPresentationActive){projectorFinishPresentationActive=true;clearProjectorFinishAnimationTimeout();view.classList.remove('projector-finish-entering','projector-finish-exiting');if(state.finishQuestionCount)view.classList.remove('projector-finish-hidden');else view.classList.add('projector-finish-hidden');}
  else if(!finish){projectorFinishPresentationActive=false;clearProjectorFinishAnimationTimeout();view.classList.remove('projector-finish-hidden','projector-finish-entering','projector-finish-exiting');hideProjectorFinishStartGraphic();}
 }
 if(role==='projector'){const intro=state.roundMode==='intro',obstacle=state.roundMode==='obstacle',speed=state.roundMode==='speed',individualOpening=state.roundMode==='opening'&&Boolean(state.spotlightPlayerId)&&state.spotlightRound!=='Lượt chung',started=Boolean(state.obstacleStarted);$('projectorView').classList.toggle('projector-intro-mode',intro);$('projectorView').classList.toggle('projector-speed-mode',speed);$('projectorView').classList.toggle('projector-opening-individual-spotlight',individualOpening);$('projectorView').classList.toggle('projector-obstacle-mode',obstacle);$('projectorView').classList.toggle('projector-obstacle-started',obstacle&&started);$('projectorObstacleView').classList.toggle('hidden',!obstacle||!started);renderProjectorFinishStartGraphic(state);if(obstacle&&started){renderProjectorObstacle(state);renderProjectorObstacleBuzzes(state);}}
 if(role==='player'&&state.roundMode==='obstacle'){const me=state.players.find(player=>player.id===myId),canAnswer=Boolean(state.independentTimer?.running&&state.independentTimer.remainingMs>0&&me&&!me.obstacleBuzzUsed);$('answerInput').disabled=!canAnswer;$('submitAnswer').disabled=!canAnswer;}
 if(role==='host'){syncHostObstacleMode();const revealed=new Set(state.obstaclePictureRevealed||[]);if(revealed.size!==hostObstacleRevealed.size||[...revealed].some(tile=>!hostObstacleRevealed.has(tile))){hostObstacleRevealed=revealed;renderHostObstacleBoard();}}
 if(role==='mc')renderMcView(state);
 if(role==='player'){
  renderPlayerQuestion(state);
  syncPlayerVideo();
 }
 if(role==='host'){renderHostSpeedReadiness(state);updateHostRoundButtons(state.roundMode||'opening');refreshFinishControls(state);updateFinishQuestionNavigation(state);$('finishQuestionPointsDisplay').textContent=Number.isInteger(state.finishQuestionPoints)?`${state.finishQuestionPoints} điểm`:'... điểm';updateGradeAnswersButton();}
 if(role==='host')setOpeningNavigationEnabled(Boolean(state.openingQuestionRound&&Number.isInteger(state.openingQuestionIndex)));
 if(role==='host'){refreshSpotlightControls(state);if(questionChanged)syncHostOpeningAnswer(state);const players=scoreboardPlayers(state);applySpotlightClass($('hostPlayers'),players);applyFinishSelectedClass($('hostPlayers'),players);}
 else if(role==='player'){const players=scoreboardPlayers(state),individualOpening=state.roundMode==='opening'&&Boolean(state.spotlightPlayerId)&&state.spotlightRound!=='Lượt chung';applySpotlightClass($('playerScoreboard'),players,individualOpening?state.spotlightPlayerId:undefined);applyFinishSelectedClass($('playerScoreboard'),players);}
 else if(role==='projector'){const players=scoreboardPlayers(state),individualOpening=state.roundMode==='opening'&&Boolean(state.spotlightPlayerId)&&state.spotlightRound!=='Lượt chung';applySpotlightClass($('projectorScoreboard'),players,individualOpening?state.spotlightPlayerId:undefined);applySpotlightClass($('projectorPlayerScoreboard'),players,individualOpening?state.spotlightPlayerId:undefined);applyFinishSelectedClass($('projectorScoreboard'),players);applyFinishSelectedClass($('projectorPlayerScoreboard'),players);}
}
function applyFinishSelectedClass(container,players){
 container.querySelectorAll('.playerrow,.projector-player').forEach((row,index)=>{
  const player=players[index];
  const selected=Boolean(player&&player.id===latest?.finishPlayerId);
  row.classList.toggle('finish-selected-player',selected);
  row.classList.toggle('finish-selected-unfocused',selected&&latest?.roundMode==='finish'&&player.focused===false);
 });
}
let mcObstacleAnswers=null;
socket.on('mc:obstacle:answers',answers=>{
 if(role!=='mc'||latest?.roundMode!=='obstacle')return;
 mcObstacleAnswers=answers;
 renderPlayerObstacleBoard(latest);
});
function renderPlayerObstacleBoard(state){
 const obstacle=state.roundMode==='obstacle';
 const active=obstacle&&Boolean(state.obstacleStarted);
 if(!obstacle)mcObstacleAnswers=null;
 const answers=role==='mc'?mcObstacleAnswers:null;
 const preview=$('mcObstacleCnvPreview'),cnvLabel=$('mcObstacleCnv'),keywordLabel=$('mcObstacleKeyword');
 const showPreview=Boolean(answers&&!active),showCrosswordAnswers=Boolean(active&&answers?.rows);
 const fullAnswer=answers?.fullAnswer?.trim()||'';
 const cnv=answers?`CNV có ${obstacleCharacterCount(fullAnswer)} ký tự: ${fullAnswer||'—'}`:'';
 preview.classList.toggle('hidden',!showPreview);
 cnvLabel.classList.toggle('hidden',!showCrosswordAnswers);
 keywordLabel.classList.toggle('hidden',!showCrosswordAnswers);
 preview.textContent=showPreview?cnv:'';
 cnvLabel.textContent=showCrosswordAnswers?cnv:'';
 keywordLabel.textContent=showCrosswordAnswers?`Hàng ngang trung tâm: ${answers.keyword?.trim()||'—'}`:'';
 $('questionDisplay').classList.toggle('player-obstacle-active',active);
 $('playerObstacleBoard').classList.toggle('hidden',!active);
 const picture=$('playerObstaclePicture');
 if(!active){
  if(picture.children.length){
   picture.querySelector('video')?.pause();picture.replaceChildren();delete picture.dataset.mediaKey;
   if(projectorObstacleMediaObjectUrl){URL.revokeObjectURL(projectorObstacleMediaObjectUrl);projectorObstacleMediaObjectUrl=null;}
  }
  return;
 }
 renderProjectorObstaclePicture(state,picture);
 const rows=$('playerObstacleRows');
 if(rows.children.length!==4){
  rows.replaceChildren();
  for(let row=0;row<4;row++){
   const line=document.createElement('div');line.className='projector-obstacle-row';
   for(let cell=0;cell<15;cell++){const circle=document.createElement('span');circle.className='projector-obstacle-circle';line.append(circle);}
   rows.append(line);
  }
 }
 [...rows.children].forEach((line,index)=>{
  const row=state.obstacleDisplayRows?.[index],verdict=row?.verdict;
  const cells=answers?.rows?.[index]??row?.cells;
  const filledCellCount=cells?.filter(character=>character.trim()).length??0;
  line.classList.toggle('has-even-character-count',role==='player'&&filledCellCount>0&&filledCellCount%2===0);
  [...line.children].forEach((circle,cell)=>{
   const character=cells?.[cell]||'';
   circle.textContent=showCrosswordAnswers||verdict==='Đ'?character:'';
   circle.classList.toggle('is-empty',!character.trim());
   circle.classList.toggle('is-revealed',verdict==='Đ');
   circle.classList.toggle('is-wrong',verdict==='S');
   circle.classList.toggle('is-selected',state.obstacleSelectedRow===index+1&&verdict!=='Đ'&&verdict!=='S');
  });
 });
}
let speedMediaLoad=null;
function clearSpeedVideoPreparation(load){
 clearTimeout(load.prepareHandle);
 load.prepareOverlay?.remove();
}
function clearSpeedMedia(){
 const load=speedMediaLoad;
 if(!load)return;
 if(role==='player'&&$('projectorVideoOverlay').dataset.kind==='speed')closeProjectorVideoOverlay();
 speedMediaLoad=null;
 if(role==='projector')$('projectorPlayerQuestion').classList.remove('speed-question-entering');
 clearTimeout(load.startHandle);
 load.controller?.abort();
 if(load.element instanceof HTMLVideoElement)load.element.pause();
 clearSpeedVideoPreparation(load);
 if(load.objectUrl)URL.revokeObjectURL(load.objectUrl);
}
function reportSpeedMediaStatus(){
 const load=speedMediaLoad;
 if(!load||!socket.connected||activeRoundMedia?.connectionId!==socket.id||!['player','projector'].includes(role))return;
 if(load.status==='ready'&&!serverClockSynchronized)return;
 const report=`${socket.id}:${load.status}`;
 if(load.report===report)return;
 load.report=report;
 socket.emit('round:media:status',{id:load.id,status:load.status});
}
function markSpeedMediaReady(load){
 if(speedMediaLoad!==load||load.status!=='loading')return;
 load.status='ready';
 clearSpeedVideoPreparation(load);
 reportSpeedMediaStatus();
 updateIndependentTimer();
}
function showSpeedVideoPreparation(container,load){
 if(speedMediaLoad!==load||load.status!=='loading')return;
 const video=load.element,overlay=document.createElement('div'),button=document.createElement('button');
 overlay.className='speed-video-preparation';
 button.type='button';
 button.className='primary speed-video-prepare';
 button.textContent='Chuẩn bị video';
 overlay.append(button);
 container.append(overlay);
 load.prepareOverlay=overlay;

 button.addEventListener('click',async()=>{
  load.preparingVideo=true;
  button.disabled=true;
  button.textContent='Đang chuẩn bị video…';
  video.classList.remove('hidden');
  load.prepareHandle=setTimeout(load.fail,10000);
  try{
   await video.play();
   if(speedMediaLoad!==load||load.status!=='loading')return;
   video.pause();
   const finishPreparation=()=>{
    video.classList.add('hidden');
    markSpeedMediaReady(load);
   };
   if(video.currentTime!==0)video.currentTime=0;
   if(video.seeking)video.addEventListener('seeked',finishPreparation,{once:true});
   else finishPreparation();
  }catch{
   load.fail();
  }
 },{once:true});
}
async function loadSpeedQuestionMedia(container,media){
 clearSpeedMedia();
 const load={id:media.id,status:'loading',element:null};
 speedMediaLoad=load;
 if(!media.url){
  container.replaceChildren();
  markSpeedMediaReady(load);
  return;
 }
 load.controller=new AbortController();
 container.textContent='Đang tải media…';
 reportSpeedMediaStatus();
 load.fail=()=>{
  if(speedMediaLoad!==load||load.status==='error')return;
  load.status='error';
  if(load.element instanceof HTMLVideoElement)load.element.pause();
  clearSpeedVideoPreparation(load);
  const retry=document.createElement('button');
  retry.type='button';
  retry.className='secondary speed-media-retry';
  retry.textContent='Tải lại media';
  retry.onclick=()=>loadSpeedQuestionMedia(container,media);
  container.replaceChildren(retry);
  reportSpeedMediaStatus();
 };
 try{
  const response=await fetch(media.url,{signal:load.controller.signal});
  if(!response.ok)throw new Error(`HTTP ${response.status}`);
  const blob=await response.blob();
  if(speedMediaLoad!==load)return;
  load.objectUrl=URL.createObjectURL(blob);
  const isVideo=media.type.startsWith('video/');
  const element=document.createElement(isVideo?'video':'img');
  load.element=element;
  element.classList.add('hidden');
  if(isVideo){
   element.muted=true;
   element.defaultMuted=true;
   element.preload='auto';
   element.playsInline=true;
   element.disablePictureInPicture=true;
   if(role==='player')element.addEventListener('ended',()=>{
    if(speedMediaLoad===load)syncPlayerVideo();
   });
  }else element.alt=media.name||'Media câu hỏi';
  element.addEventListener(isVideo?'canplay':'load',()=>{
   if(!load.preparingVideo)markSpeedMediaReady(load);
  },{once:true});
  element.addEventListener('error',load.fail,{once:true});
  container.replaceChildren(element);
  element.src=load.objectUrl;
  if(isVideo&&role==='player')load.prepareHandle=setTimeout(()=>showSpeedVideoPreparation(container,load),3000);
 }catch(error){
  if(error.name!=='AbortError')load.fail();
 }
}
function syncSpeedMediaPlayback(now){
 const load=speedMediaLoad;
 const timer=latest?.independentTimer;
 if(load?.status!=='ready'||latest?.speedQuestion?.id!==load.id)return;
 const {element}=load;
 const connected=socket.connected&&activeRoundMedia?.connectionId===socket.id&&serverClockSynchronized;
 const started=Boolean(connected&&timer.startedAt&&now>=timer.startedAt);
 const duration=timer.duration*1000;
 const active=timer.running&&started&&now<timer.deadline;
 const resumed=timer.running?timer.deadline-timer.startedAt<duration:timer.remainingMs<duration;
 const readyAt=latest.speedQuestion.readyAt;
 const isImage=activeRoundMedia?.type?.startsWith('image/');
 const questionRevealAt=latest.speedQuestion.questionRevealAt;
 const questionVisible=connected&&(activeRoundMedia?.url?questionRevealAt&&now>=questionRevealAt:started||resumed);
 const mediaVisible=questionVisible&&(isImage||started||resumed);
 if(role==='player'&&element instanceof HTMLVideoElement&&load.playing!==active){
  load.playing=active;
  syncPlayerVideo();
 }
 $(role==='projector'?'projectorPlayerQuestion':'questionDisplay').classList.toggle('speed-question-waiting',!questionVisible);
 element?.classList.toggle('hidden',!mediaVisible);
 if(role==='projector')$('projectorPlayerQuestion').classList.toggle('speed-question-entering',Boolean(activeRoundMedia?.url&&questionVisible));
 if(role==='projector'&&connected&&readyAt&&now>=readyAt&&!load.openCuePlayed){
  load.openCuePlayed=true;
  if(now-readyAt<500)queueProjectorAudio('speedQuestionOpen');
 }
 const wakeAt=Math.min(readyAt>now?readyAt:Infinity,questionRevealAt>now?questionRevealAt:Infinity,timer.running&&timer.startedAt>now?timer.startedAt:Infinity);
 if(Number.isFinite(wakeAt)&&connected){
  if(!load.startHandle||load.scheduledAt!==wakeAt){
   clearTimeout(load.startHandle);
   load.scheduledAt=wakeAt;
   load.startHandle=setTimeout(()=>{load.startHandle=null;updateIndependentTimer();},Math.ceil(wakeAt-now));
  }
 }else{
  clearTimeout(load.startHandle);
  load.startHandle=null;
 }
 if(!active){
  if(element instanceof HTMLVideoElement&&!element.paused)element.pause();
  return;
 }
 if(load.playedAt===timer.startedAt)return;
 load.playedAt=timer.startedAt;
 if(role==='projector'&&timer.deadline-timer.startedAt===duration&&now-timer.startedAt<500)queueProjectorAudio(`tt${timer.duration}`);
 if(element instanceof HTMLVideoElement){
  const position=(duration-(timer.deadline-now))/1000;
  if(position>=element.duration)return;
  if(Math.abs(element.currentTime-position)>.15)element.currentTime=position;
  if(role==='player'&&$('projectorVideoOverlay').dataset.kind==='speed')playPlayerOverlayVideo(element);
  else element.play().catch(error=>{if(error.name!=='AbortError')load.fail();});
 }
}
function renderPlayerQuestion(state){
 const projector=role==='projector';
 const display=$(projector?'projectorPlayerQuestion':'questionDisplay'),text=$(projector?'projectorPlayerQuestionText':'questionDisplayText'),container=$(projector?'projectorPlayerQuestionMedia':'questionDisplayMedia');
 const media=state.speedQuestion?.id&&state.speedQuestion.id===activeRoundMedia?.id?activeRoundMedia:null;
 const speed=state.roundMode==='speed',question=state.question||'';
 const hasQuestion=Boolean(question.trim()),hasMedia=Boolean(media?.url);
 const hasMediaLayout=hasMedia||Boolean(projector&&speed&&projectorSpeedAnswerUrl);
 if(!projector)renderPlayerObstacleBoard(state);
 display.classList.toggle('hidden',role!=='player'&&speed&&!hasQuestion&&!hasMediaLayout);
 display.classList.toggle('round-media-active',hasMediaLayout);
 display.classList.toggle('speed-question-waiting',speed);
 text.classList.toggle('hidden',speed&&!hasQuestion);
 text.textContent=question;
 if(projector&&hasMediaLayout)requestAnimationFrame(fitProjectorSpeedLayout);
 if(!projector)requestAnimationFrame(fitPlayerQuestion);
 container.classList.toggle('hidden',!hasMedia);
 if(!media){
  clearSpeedMedia();
  container.replaceChildren();
  return;
 }
 if(speedMediaLoad?.id!==media.id)loadSpeedQuestionMedia(container,media);
 else reportSpeedMediaStatus();
 syncSpeedMediaPlayback(displayNow());
}
function hideProjectorIntroMedia(){
 const container=$('projectorIntroMedia');
 clearPresentationMedia(container);
 container.classList.add('hidden');
 container.setAttribute('aria-hidden','true');
}
function hideProjectorCredits(){
 clearTimeout(projectorCreditsTimeout);
 projectorCreditsTimeout=null;
 const credits=$('projectorCredits'),view=$('projectorView');
 credits.classList.add('hidden');
 if(credits.parentElement!==view)view.append(credits);
}
socket.on('projector:intro:credits',({showAt,serverTime,credits:content}={})=>{
 if(role!=='projector'||latest?.roundMode!=='intro'||!content)return;
 hideProjectorCredits();
 const now=serverClockSynchronized?displayNow():serverTime;
 projectorCreditsTimeout=setTimeout(()=>{
  projectorCreditsTimeout=null;
  hideProjectorMcName();
  const credits=$('projectorCredits'),overlay=$('projectorVideoOverlay');
  $('projectorCreditsTitle').textContent=content.title;
  $('projectorCreditsDate').textContent=content.production;
  $('projectorCreditsCopyright').textContent=content.copyright;
  let columnCount=0;
  $('projectorCreditsList').replaceChildren(...content.entries.map(({role,name})=>{
   const entry=document.createElement('div'),label=document.createElement('dt');
   label.textContent=role;
   entry.append(label);
   const lines=name.split(/\r\n?|\n/u).map(line=>line.trim()).filter(Boolean);
   columnCount+=Math.max(1,Math.ceil(lines.length/3));
   if(lines.length){
    const columns=document.createElement('dd');
    for(let index=0;index<lines.length;index+=3){
     const column=document.createElement('span');
     column.textContent=lines.slice(index,index+3).join('\n');
     columns.append(column);
    }
    entry.append(columns);
   }
   return entry;
  }));
  if(overlay.open)overlay.append(credits);
  credits.classList.remove('hidden');
  const roll=credits.querySelector('.projector-credits-roll');
  const screensToScroll=roll.offsetWidth/Math.max(1,credits.clientWidth)-1;
  const duration=Math.max(6+columnCount*6,screensToScroll*12);
  credits.style.setProperty('--projector-credits-duration',`${duration}s`);
 },Math.max(0,showAt-now));
});
function loadProjectorMcName(){
 projectorMcNameMedia??=fetch('/DoHoa/MCName.webp').then(response=>{
  if(!response.ok)throw new Error(`HTTP ${response.status}`);
  return response.blob();
 }).catch(()=>{
  projectorMcNameMedia=null;
  return null;
 });
 return projectorMcNameMedia;
}
function hideProjectorMcName(){
 const cue=projectorMcNameCue;
 if(!cue)return;
 projectorMcNameCue=null;
 clearTimeout(cue.timer);
 $('projectorMcName').classList.add('hidden');
 $('projectorMcNameImage').removeAttribute('src');
 $('projectorMcNameText').textContent='';
 if(cue.url)URL.revokeObjectURL(cue.url);
}
socket.on('projector:intro:mc-name',({hostName,showAt,serverTime}={})=>{
 if(role!=='projector'||latest?.roundMode!=='intro')return;
 hideProjectorCredits();
 hideProjectorMcName();
 const media=loadProjectorMcName(),cue={};
 projectorMcNameCue=cue;
 const now=serverClockSynchronized?displayNow():serverTime;
 cue.timer=setTimeout(async()=>{
  const blob=await media;
  if(projectorMcNameCue!==cue)return;
  if(!blob){
   hideProjectorMcName();
   toast('Không thể tải đồ họa tên MC.');
   return;
  }
  const graphic=$('projectorMcName'),image=$('projectorMcNameImage'),name=$('projectorMcNameText');
  cue.url=URL.createObjectURL(blob);
  image.src=cue.url;
  try{
   await image.decode();
  }catch{
   if(projectorMcNameCue===cue){
    hideProjectorMcName();
    toast('Không thể hiển thị đồ họa tên MC.');
   }
   return;
  }
  if(projectorMcNameCue!==cue)return;
  name.textContent=hostName||'';
  name.style.removeProperty('--projector-mc-name-fit');
  graphic.classList.remove('hidden');
  const textWidth=name.getBoundingClientRect().width,slotWidth=name.parentElement.getBoundingClientRect().width;
  if(textWidth>slotWidth)name.style.setProperty('--projector-mc-name-fit',slotWidth/textWidth);
  cue.timer=setTimeout(hideProjectorMcName,6000);
 },Math.max(0,showAt-now));
});
socket.on('projector:intro:media',media=>{
 if(role!=='projector'||(!media?.data&&!media?.youtubeId&&!media?.src))return;
 hideProjectorCredits();
 const container=$('projectorIntroMedia');
 hideProjectorIntroMedia();
 container.classList.remove('hidden');
 container.setAttribute('aria-hidden','false');
 showPresentationMedia(container,media);
});
socket.on('projector:intro:hide',()=>{
 hideProjectorIntroMedia();
 hideProjectorMcName();
 hideProjectorCredits();
});
socket.on('projector:video:stop',()=>{
 if(role!=='projector')return;
 document.querySelectorAll('#projectorView video, #projectorVideoOverlay video').forEach(video=>{video.autoplay=false;video.pause();});
 hideProjectorIntroMedia();
 hideProjectorMcName();
 hideProjectorCredits();
});
socket.on('round:media',media=>{
 if(role==='projector'){projectorSpeedAnswersSuspended=false;hideProjectorSpeedAnswer();}
 if(role==='host'){
  if(latest?.roundMode!=='obstacle')return;
  activeRoundMedia=media&&typeof media.data!=='undefined'?media:null;
  activeRoundMediaVersion++;
  renderHostObstacleBoard();
  return;
 }
 if(!['player','projector','mc'].includes(role))return;
 activeRoundMedia=media?.id?{...media,connectionId:socket.id}:media&&typeof media.data!=='undefined'?media:null;
 activeRoundMediaVersion++;
 if(latest){
  renderPlayerQuestion(latest);
  if(role==='player')syncPlayerVideo();
  if(role==='projector'&&latest.roundMode==='obstacle')renderProjectorObstacle(latest);
 }
});
socket.on('host:database:questions:update',questions=>{
 if(role!=='host'||!Array.isArray(questions))return;
 databaseQuestions=questions;
 refreshSpotlightControls(latest);
 syncHostOpeningAnswer(latest);
});
socket.on('host:finish:answer',({answer}={})=>{
 if(role==='host'&&typeof answer==='string')setHostAnswerNote(answer);
});
socket.on('host:database:speed-questions:update',questions=>{
 if(role!=='host'||!Array.isArray(questions))return;
 speedQuestionSlots=questions;
 renderSpeedQuestionSelect();
 syncHostOpeningAnswer(latest);
});
function setOpeningNavigationEnabled(enabled){$('nextOpeningQuestion').disabled=!enabled;$('previousOpeningQuestion').disabled=!enabled;}
function publishHostAnswerNote(){
 if(role==='host'&&socket.connected)socket.emit('host:mc:answer',{answer:$('hostAnswerNote').value});
}
function setHostAnswerNote(answer){
 const note=$('hostAnswerNote');
 if(note.value===answer)return;
 note.value=answer;
 publishHostAnswerNote();
}
$('hostAnswerNote').addEventListener('input',publishHostAnswerNote);
function applySpotlightClass(container,players,forcedHighlightedId){const highlightedId=forcedHighlightedId===undefined?(latest?.buzzerAlwaysOpen?fastestBuzzerId(latest.buzzes):latest?.spotlightPlayerId):forcedHighlightedId;[...container.querySelectorAll('.playerrow,.projector-player')].forEach((row,index)=>row.classList.toggle('spotlight-player',players[index]?.id===highlightedId));}
function syncHostOpeningAnswer(state){
 if(role!=='host')return;
 if(state?.roundMode==='bonus'){
  setHostAnswerNote(databaseQuestions.find(question=>question.id===openedBonusQuestionId)?.answer||'');
  return;
 }
 if(state?.roundMode==='finish'){
  if(!Number.isInteger(state.finishQuestionIndex))setHostAnswerNote('');
  return;
 }
 if(activeSpeedQuestionSlot!==null&&!state?.openingQuestionRound){
  setHostAnswerNote(speedQuestionSlots[activeSpeedQuestionSlot]?.answer||'');
  return;
 }
 if(!state?.openingQuestionRound||!Number.isInteger(state.openingQuestionIndex))return;
 const questions=databaseQuestions.filter(question=>question.round===state.openingQuestionRound).sort((a,b)=>(a.sourceRow||0)-(b.sourceRow||0));
 setHostAnswerNote(questions[state.openingQuestionIndex]?.answer||'');
}
function renderProjectorObstacle(state){
 const rows=$('projectorObstacleRows'),picture=$('projectorObstaclePicture'),question=$('projectorObstacleQuestion');
 const pictureOpen=Boolean(state.obstaclePictureOpen);
 picture.classList.toggle('hidden',!pictureOpen);
 picture.setAttribute('aria-hidden',String(!pictureOpen));
 rows.classList.toggle('hidden',pictureOpen);
 question.parentElement.classList.toggle('hidden',pictureOpen);
 if(pictureOpen)renderProjectorObstaclePicture();
 if(rows.children.length!==4){
  rows.replaceChildren();
  for(let row=0;row<4;row++){
   const line=document.createElement('div');line.className='projector-obstacle-row';
   for(let cell=0;cell<15;cell++){const circle=document.createElement('span');circle.className='projector-obstacle-circle';line.append(circle);}
   rows.append(line);
  }
 }
 [...rows.children].forEach((line,rowIndex)=>{
  const cells=projectorObstacleAnswerCells[rowIndex]||[],verdict=projectorObstacleVerdicts[rowIndex+1];
  const characterCount=obstacleCharacterCount(cells.join(''));
  line.classList.toggle('has-even-character-count',characterCount>0&&characterCount%2===0);
  [...line.children].forEach((circle,cellIndex)=>{
   const character=cells[cellIndex]||'';
   circle.textContent=character;
   circle.classList.toggle('is-empty',!character.trim());
   circle.classList.toggle('is-revealed',verdict==='Đ');
   circle.classList.toggle('is-wrong',verdict==='S');
   circle.classList.toggle('is-selected',state.obstacleSelectedRow===rowIndex+1&&verdict!=='Đ'&&verdict!=='S');
  });
 });
 question.textContent=state.question||'';
 if(!pictureOpen)requestAnimationFrame(fitProjectorObstacleQuestion);
}
function renderProjectorObstaclePicture(state=latest,picture=$('projectorObstaclePicture')){const revealed=[...(state?.obstaclePictureRevealed||[])].sort().join(','),mediaKey=`${activeRoundMedia?activeRoundMediaVersion:'none'}:${revealed}`;if(picture.dataset.mediaKey!==mediaKey){picture.replaceChildren();if(projectorObstacleMediaObjectUrl){URL.revokeObjectURL(projectorObstacleMediaObjectUrl);projectorObstacleMediaObjectUrl=null;}picture.dataset.mediaKey=mediaKey;if(activeRoundMedia?.data){projectorObstacleMediaObjectUrl=URL.createObjectURL(new Blob([activeRoundMedia.data],{type:activeRoundMedia.type}));const media=document.createElement(activeRoundMedia.type.startsWith('video/')?'video':'img');media.src=projectorObstacleMediaObjectUrl;media.alt=activeRoundMedia.name||'Ảnh Vượt chướng ngại vật';if(media instanceof HTMLVideoElement){media.muted=true;media.loop=true;media.autoplay=true;media.playsInline=true;media.play().catch(()=>{});}picture.append(media);}else{const placeholder=document.createElement('span');placeholder.className='projector-obstacle-picture-empty';placeholder.textContent='Chưa có ảnh Vượt chướng ngại vật';picture.append(placeholder);}const tiles=[['1','obstacle-mask-top-left','top-left','M0 0H500V140.625H220V281.25H0Z'],['2','obstacle-mask-top-right','top-right','M500 0H1000V281.25H780V140.625H500Z'],['3','obstacle-mask-bottom-right','bottom-right','M780 281.25H1000V562.5H500V421.875H780Z'],['4','obstacle-mask-bottom-left','bottom-left','M0 281.25H220V421.875H500V562.5H0Z'],['5','obstacle-mask-center','center','M220 140.625H780V421.875H220Z']];for(const [label,shape,position,pathData] of tiles){if(state?.obstaclePictureRevealed?.includes(label))continue;const mask=document.createElement('div');mask.className=`projector-obstacle-mask obstacle-mask ${shape}`;const outline=document.createElementNS('http://www.w3.org/2000/svg','svg');outline.classList.add('projector-obstacle-outline');outline.setAttribute('viewBox','0 0 1000 562.5');outline.setAttribute('preserveAspectRatio','none');const path=document.createElementNS('http://www.w3.org/2000/svg','path');path.setAttribute('d',pathData);path.setAttribute('fill','none');path.setAttribute('stroke','#ffd700');path.setAttribute('stroke-width','12');path.setAttribute('stroke-linejoin','round');path.setAttribute('vector-effect','non-scaling-stroke');outline.append(path);const text=document.createElement('span');text.className=`obstacle-mask-label ${position}`;text.textContent=label;mask.append(outline,text);picture.append(mask);}}}
function fitProjectorObstacleQuestion(){fitQuestionText($('projectorObstacleQuestion'));}
let projectorFinishStarActivation=0;
function syncProjectorFinishStar(state,previous){
 const star=$('projectorFinishStar');
 const active=state.roundMode==='finish'&&Boolean(state.finishNshv);
 star.classList.toggle('hidden',!active);
 if(!active){star.replaceChildren();return;}
 if(previous?.roundMode==='finish'&&previous.finishNshv&&star.firstElementChild)return;
 const image=document.createElement('img');image.alt='';
 image.src='/DoHoa/nshv-star.webp?activation='+(++projectorFinishStarActivation);
 star.replaceChildren(image);
}
function renderProjectorRoundScores(state){
 const board=$('projectorHorizontalScores');
 const openingSelected=state.roundMode==='opening'&&Boolean(state.spotlightRound);
 const common=openingSelected&&state.spotlightRound==='Lượt chung';
 const individual=openingSelected&&!common;
 const finish=state.roundMode==='finish';
 const bonus=state.roundMode==='bonus';
 const players=scoreboardPlayers(state);
 const showDetail=individual||finish;
 const visible=(openingSelected||finish||bonus)&&players.length>0;
 const selectedId=finish?state.finishPlayerId:individual?state.spotlightPlayerId:null;
 const fastestId=!bonus&&state.buzzerAlwaysOpen?fastestBuzzerId(state.buzzes):state.winnerId;
 $('projectorView').classList.toggle('projector-full-width-question',common||bonus);
 $('projectorScoreboard').classList.toggle('hidden',showDetail);
 $('projectorScoreDetail').classList.toggle('hidden',!showDetail);
 if(showDetail){
  const label=$('projectorScoreDetailLabel');
  label.classList.toggle('projector-score-detail-label-finish',finish);
  if(finish){
   const points=state.finishQuestionPoints??state.finishEndingQuestionPoints;
   label.textContent=Number.isInteger(points)?`${points} điểm`:'';
  }else{
   const current=state.openingQuestionRound===state.spotlightRound&&Number.isInteger(state.openingQuestionIndex)?state.openingQuestionIndex+1:0;
   label.textContent=`${current}/${state.openingSelectedRoundQuestionCount}`;
  }
  const player=state.players.find(player=>player.id===selectedId);
  $('projectorScoreDetailPoints').textContent=player?.score??'–';
 }
 board.classList.toggle('hidden',!visible);
 if(!visible){
  board.replaceChildren();
  return;
 }
 // Keep the cells mounted so room updates don't restart their entrance animations.
 while(board.children.length>players.length)board.lastElementChild.remove();
 players.forEach((player,index)=>{
  let cell=board.children[index];
  if(!cell){
   cell=document.createElement('div');
   cell.style.setProperty('--horizontal-score-index',index);
   board.append(cell);
  }
  const selected=player.id===selectedId;
  const wonBuzzer=(common||finish||bonus)&&player.id===fastestId;
  cell.classList.toggle('spotlight-player',selected&&!wonBuzzer);
  cell.classList.toggle('fastest-buzzer',wonBuzzer);
  cell.textContent=selected?player.name:`${player.name} (${player.score})`;
 });
}
function renderProjector(state,previous){
 const gradient=state.projectorQuestionGradient??defaultProjectorQuestionGradient;
 $('projectorView').dataset.questionGradient=gradient;
 $('answerRevealDialog').dataset.questionGradient=gradient;
 renderProjectorRoundScores(state);
 syncProjectorFinishStar(state,previous);syncProjectorSummary(state);$('projectorView').classList.toggle('projector-summary-mode',state.roundMode==='summary');const playerRound=state.roundMode==='obstacle'||state.roundMode==='speed';$('projectorView').classList.toggle('projector-round-player-mode',playerRound);
 // Keep the last projected question during the End animation.
 const endingRound=(state.roundMode==='opening'&&state.openingSelectionResetPending)||(state.roundMode==='finish'&&state.finishSelectionResetPending);
 if(state.question||!endingRound)$('projectorQuestion').textContent=state.question||'';
 fitProjectorQuestion();const board=$('projectorScoreboard');board.innerHTML='';const projectorPlayerBoard=$('projectorPlayerScoreboard');projectorPlayerBoard.innerHTML='';const fastestId=state.buzzerAlwaysOpen?fastestBuzzerId(state.buzzes):state.winnerId;const players=scoreboardPlayers(state);if(!players.length){const empty=document.createElement('p');empty.className='projector-empty';empty.textContent='Đang chờ thí sinh';board.append(empty);const playerEmpty=document.createElement('p');playerEmpty.className='muted';playerEmpty.textContent='Đang chờ thí sinh';projectorPlayerBoard.append(playerEmpty);}else{players.forEach(p=>{const row=document.createElement('div');row.className='projector-player';if(p.id===fastestId)row.classList.add('fastest-buzzer');const identity=document.createElement('div');identity.className='projector-player-identity';const name=document.createElement('strong');name.textContent=p.name;identity.append(name);const score=document.createElement('strong');score.className='projector-player-score';score.textContent=p.score;row.append(identity,score);board.append(row);projectorPlayerBoard.append(scoreRow(p,false,p.id===fastestId));});}scaleProjectorScoreboard();renderPlayerQuestion(state);applySpotlightClass(projectorPlayerBoard,players);}
function fastestBuzzerId(buzzes=[]){return buzzes[0]?.playerId||null;}
function fitQuestionText(text,container=text,{allowNarrow=true,fontWeight='700'}={}){
 if(!text||!container||!container.clientWidth||!container.clientHeight)return;
 text.style.removeProperty('font-size');
 text.style.setProperty('font-family','Arial, sans-serif','important');
 text.style.setProperty('font-weight',fontWeight,'important');
 const styles=getComputedStyle(text),containerStyles=getComputedStyle(container);
 const width=container.clientWidth-parseFloat(containerStyles.paddingLeft)-parseFloat(containerStyles.paddingRight);
 const height=container.clientHeight-parseFloat(containerStyles.paddingTop)-parseFloat(containerStyles.paddingBottom);
 if(width<=0||height<=0)return;
 const baseSize=parseFloat(styles.fontSize),lineHeight=parseFloat(styles.lineHeight)/baseSize||1.2;
 // Measure contestant text in its actual grid or flex box.
 const measure=allowNarrow?document.createElement('div'):text;
 if(allowNarrow){
  measure.textContent=text.textContent;
  Object.assign(measure.style,{position:'fixed',left:'-100000px',top:'0',width:width+'px',height:'auto',minHeight:'0',maxHeight:'none',overflow:'visible',display:'block',padding:'0',border:'0',whiteSpace:'pre-wrap',overflowWrap:'anywhere',fontSize:baseSize+'px',lineHeight:String(lineHeight),fontFamily:styles.fontFamily,fontWeight:styles.fontWeight,fontStyle:styles.fontStyle,letterSpacing:styles.letterSpacing});
  for(const property of ['font-family','font-weight','font-style'])measure.style.setProperty(property,measure.style.getPropertyValue(property),'important');
  document.body.append(measure);
 }
 const useNarrow=allowNarrow&&measure.getBoundingClientRect().height>4*baseSize*lineHeight+.5;
 if(useNarrow){
  for(const element of [text,measure]){
   element.style.setProperty('font-family','"Barlow Condensed", Arial, sans-serif','important');
   element.style.setProperty('font-weight','500','important');
  }
 }
 const fitOnScreen=text.id==='projectorQuestion';
 const fits=size=>{
  if(allowNarrow&&!fitOnScreen){
   measure.style.fontSize=size+'px';
   return measure.getBoundingClientRect().height<=height;
  }
  text.style.fontSize=size+'px';
  return text.scrollHeight<=Math.min(text.clientHeight,Math.floor(height))&&text.scrollWidth<=text.clientWidth;
 };
 let size=baseSize;
 if(useNarrow||!fits(baseSize)){
  // Long questions may grow beyond the original Arial size to use the available box.
  let low=.5,high=useNarrow?Math.max(baseSize,height/lineHeight):baseSize;
  for(let i=0;i<20;i++){
   const candidate=(low+high)/2;
   if(fits(candidate))low=candidate;else high=candidate;
  }
  size=low;
 }
 text.style.fontSize=size+'px';
 if(allowNarrow)measure.remove();
}
// Load the bundled face before remeasuring questions with its actual metrics.
document.fonts.load('500 27px "Barlow Condensed"').then(()=>{
 fitProjectorQuestion();
 fitProjectorObstacleQuestion();
 fitPlayerQuestion();
}).catch(error=>console.warn('Could not load Barlow Condensed:',error));
function fitProjectorQuestion(){fitQuestionText($('projectorQuestion'));}
function fitProjectorSpeedLayout(){
 const layout=$('projectorPlayerQuestion');
 if(!layout.classList.contains('round-media-active')||!layout.clientHeight)return;
 const question=$('projectorPlayerQuestionText');
 const media=$('projectorPlayerQuestionMedia').parentElement;
 const width=Math.max(question.offsetWidth,media.offsetWidth);
 const height=question.offsetHeight+media.offsetHeight+parseFloat(getComputedStyle(layout).rowGap);
 if(width>0&&height>0)layout.style.setProperty('--speed-layout-scale',Math.min(1,layout.clientWidth/width,layout.clientHeight/height));
}
const speedLayoutObserver=new ResizeObserver(fitProjectorSpeedLayout);
speedLayoutObserver.observe($('projectorPlayerQuestion'));
speedLayoutObserver.observe($('projectorPlayerQuestionText'));
function fitPlayerQuestion(){
 const text=$('questionDisplayText'),display=$('questionDisplay');
 const contestant=role==='player';
 let container=display;
 if(display.classList.contains('player-obstacle-active'))container=$('playerQuestionTextArea');
 else if(contestant&&display.classList.contains('round-media-active'))container=text;
 fitQuestionText(text,container,{allowNarrow:false,fontWeight:contestant?'400':'700'});
}
function scaleProjectorScoreboard(){if(!$('projectorView')||$('projectorView').classList.contains('hidden'))return;const panel=document.querySelector('.projector-score-panel'),board=$('projectorScoreboard');if(!panel||!board)return;const players=board.querySelectorAll('.projector-player');if(!players.length){board.style.setProperty('--projector-rows','1');board.style.setProperty('--projector-scale','1');return;}const rowHeight=board.clientHeight/players.length,scale=Math.max(.15,Math.min(1,rowHeight/148.5,board.clientWidth/607.5));board.style.setProperty('--projector-rows',String(players.length));board.style.setProperty('--projector-scale',String(scale));}
const projectorObserver=new ResizeObserver(()=>{scaleProjectorScoreboard();fitProjectorQuestion();});projectorObserver.observe(document.querySelector('.projector-score-panel'));projectorObserver.observe(document.querySelector('.projector-question-panel'));window.addEventListener('resize',()=>{scaleProjectorScoreboard();fitProjectorQuestion();});
const projectorHorizontalScores=$('projectorHorizontalScores');
const projectorHorizontalScoresObserver=new ResizeObserver(()=>{
 projectorHorizontalScores.closest('.projector-stage').style.setProperty('--horizontal-scores-height',`${projectorHorizontalScores.offsetHeight}px`);
});
projectorHorizontalScoresObserver.observe(projectorHorizontalScores);
const playerQuestionObserver=new ResizeObserver(()=>fitPlayerQuestion());playerQuestionObserver.observe($('questionDisplay'));window.addEventListener('resize',()=>requestAnimationFrame(fitPlayerQuestion));
function scoreRow(p,actions,highlight=false){const row=document.createElement('div');row.className='playerrow';if(highlight||(latest?.roundMode==='obstacle'&&p.obstacleBuzzed))row.classList.add('fastest-buzzer');if((actions||(role==='player'&&p.id!==myId))&&p.focused===false){row.classList.add('unfocused-player');row.title='Thí sinh đang rời khỏi trang này hoặc không focus vào trang.';}const name=document.createElement('div');name.innerHTML=`<div class="playername"><i class="${p.connected?'connected':'connected disconnected'}"></i></div><div class="playerteam"></div>`;name.querySelector('.playername').append(document.createTextNode(p.name));name.querySelector('.playerteam').textContent=p.team;const pts=document.createElement('div');pts.className='points';pts.textContent=p.score;row.append(name,pts);if(actions){const a=document.createElement('div');a.className='scoreactions';const customInput=document.createElement('input');customInput.type='number';customInput.min='-100';customInput.max='1000';customInput.step='1';customInput.placeholder='Điểm';customInput.setAttribute('aria-label',`Số điểm thay đổi cho ${p.name}`);const customButton=document.createElement('button');customButton.textContent='✓';customButton.setAttribute('aria-label',`Áp dụng điểm cho ${p.name}`);customButton.title='Áp dụng số điểm đã nhập';customButton.onclick=()=>{const delta=Number(customInput.value);if(!Number.isInteger(delta)||delta< -100||delta>1000)return toast('Nhập số nguyên từ -100 đến 1000.');changeScore(p.id,delta);};a.append(customInput,customButton);const rm=document.createElement('button');rm.textContent='×';rm.title='Xóa người chơi';rm.onclick=()=>emitAck('host:remove',{playerId:p.id});a.append(rm);row.append(a);}return row;}
async function changeScore(playerId,delta){const r=await emitAck('host:score',{playerId,delta});if(!r.ok){toast(r.error);return false;}return true;}
async function judgeObstacleBuzzer(playerId,correct){if(!correct){const player=latest?.players?.find(item=>item.id===playerId);if(!window.confirm(`Bạn có muốn chấm sai và dừng phần thi của thí sinh ${player?.name||''} không?`))return;}let expectedPoints;if(correct){const preview=await emitAck('host:obstacle:bonus',{playerId});if(!preview.ok)return toast(preview.error);expectedPoints=preview.points;if(!window.confirm(`Bạn có muốn cộng thêm cho thí sinh này ${expectedPoints} điểm do trả lời đúng CNV không?`))return;}const result=await emitAck('host:obstacle:judge',{playerId,correct,expectedPoints});if(!result.ok){toast(result.error);return;}if(correct){for(let tile=1;tile<=5;tile++)hostObstacleRevealed.add(String(tile));hostObstacleVerdicts=Object.fromEntries([1,2,3,4,5].map(row=>[row,'Đ']));renderHostObstacleBoard();}toast(correct?`Đã cộng ${result.points} điểm CNV.`:'Đã ghi nhận thí sinh trả lời sai.');}
$('toggleRoomLock').onclick=async()=>{
 const locked=!latest?.playerJoinLocked;
 const result=await emitAck('host:room-lock',{locked});
 if(!result.ok)return toast(result.error);
 toast(locked?'Đã khóa phòng.':'Đã mở khóa phòng.');
};
$('toggleHostScoreEdit').onclick=event=>{
 const button=event.currentTarget;
 const editing=$('hostPlayers').classList.toggle('is-editing');
 button.setAttribute('aria-expanded',String(editing));
 button.textContent=editing?'Xong':'Sửa';
};
function updateHostPlayerPingLabel(label,player){
 const connected=socket.connected&&hostConnectionId===socket.id;
 const reading=connected&&player.connected?hostPlayerPings.get(player.id):null;
 let text='—',quality='unknown',description='Chờ đo ping';
 if(!connected)description='Host mất kết nối tới máy chủ';
 else if(!player.connected)description='Thí sinh mất kết nối';
 else if(reading?.status==='ok'){
  const ping=reading.pingMs;
  text=`${ping}ms`;
  quality=ping<80?'good':ping<=150?'fair':'poor';
  description=`Ping tới máy chủ: ${ping} ms`;
 }else if(reading?.status==='timeout'){
  text='Timeout';quality='poor';description='Thí sinh chưa phản hồi trong 3 giây';
 }
 label.textContent=text;
 label.dataset.quality=quality;
 label.title=description;
 label.setAttribute('aria-label',description);
}
socket.on('host:player:ping',({code,playerId,status,pingMs}={})=>{
 if(role!=='host'||hostConnectionId!==socket.id||code!==roomCode)return;
 const player=latest?.players.find(item=>item.id===playerId);
 if(!player?.connected)return;
 if(status==='pending')hostPlayerPings.delete(playerId);
 else if(status==='timeout'||(status==='ok'&&Number.isFinite(pingMs)&&pingMs>=0))hostPlayerPings.set(playerId,{status,pingMs});
 else return;
 const label=$(`hostPlayerPing-${playerId}`);
 if(label)updateHostPlayerPingLabel(label,player);
});
function renderHostPlayers(players,fastestId,state){
 const board=$('hostPlayers');
 const connectedIds=new Set((state?.players||players).filter(player=>player.connected).map(player=>player.id));
 for(const playerId of hostPlayerPings.keys())if(!connectedIds.has(playerId))hostPlayerPings.delete(playerId);
 board.innerHTML='';
 if(!players.length){
  board.innerHTML='<p class="muted">Chưa có người chơi. Chia sẻ mã phòng để mọi người tham gia.</p>';
  return;
 }
 players.forEach((player,index)=>{
  const row=scoreRow(player,true,player.id===fastestId);
  const ping=document.createElement('span');
  ping.className='host-player-ping';
  ping.id=`hostPlayerPing-${player.id}`;
  updateHostPlayerPingLabel(ping,player);
  row.querySelector('.playername .connected').after(ping);
  const actions=row.querySelector('.scoreactions');
  const rename=document.createElement('button');
  rename.type='button';
  rename.textContent='✎';
  rename.title='Đổi tên thí sinh';
  rename.setAttribute('aria-label',`Đổi tên thí sinh ${player.name}`);
  rename.onclick=async()=>{
   const name=window.prompt('Nhập tên thí sinh mới (tối đa 24 ký tự)',player.name);
   if(name===null||name===player.name)return;
   const result=await emitAck('host:player:rename',{playerId:player.id,name});
   if(!result.ok)toast(result.error);
  };
  actions.append(rename);
  for(const [symbol,direction,label] of [['↑',-1,'lên'],['↓',1,'xuống']]){
   const button=document.createElement('button');
   button.type='button';
   button.textContent=symbol;
   button.title=`Chuyển ${player.name} ${label} một vị trí`;
   button.setAttribute('aria-label',button.title);
   button.disabled=index+direction<0||index+direction>=players.length;
   button.onclick=async()=>{
    const result=await emitAck('host:player:move',{playerId:player.id,direction});
    if(!result.ok)toast(result.error);
   };
   actions.append(button);
  }
  const obstacleOpen=state?.roundMode==='obstacle'&&!state.obstacleSolved;
  const obstaclePending=obstacleOpen&&player.obstacleBuzzed&&!player.obstacleBuzzJudged;
  const obstacleRetryId=obstacleOpen?player.obstacleRetryId:null;
  const finishPending=state?.roundMode==='finish'&&state.finishStealPending&&player.id===fastestId;
  if(obstacleRetryId){
   const judging=document.createElement('div');
   judging.className='score-judging';
   const button=document.createElement('button');
   button.type='button';
   button.textContent='Cho thi tiếp';
   button.setAttribute('aria-label',`Cho ${player.name} thi tiếp`);
   button.onclick=async()=>{
    button.disabled=true;
    try{
     const result=await emitAck('host:obstacle:continue',{playerId:player.id,retryId:obstacleRetryId});
     if(!result.ok)toast(result.error);
    }finally{button.disabled=false;}
   };
   judging.append(button);
   row.insertBefore(judging,actions);
  }else if(obstaclePending||finishPending){
   const judging=document.createElement('div');
   judging.className='score-judging';
   judging.setAttribute('role','group');
   judging.setAttribute('aria-label',`Chấm lượt bấm chuông của ${player.name}`);
   for(const [label,correct] of [['Đúng',true],['Sai',false]]){
    const button=document.createElement('button');
    button.type='button';
    button.textContent=label;
    button.dataset.verdict=correct?'Đ':'S';
    button.onclick=async()=>{
     if(obstaclePending)return judgeObstacleBuzzer(player.id,correct);
     const result=await emitAck('host:finish:judge',{correct,buzzerPlayerId:player.id});
     if(!result.ok)toast(result.error);
    };
    judging.append(button);
   }
   row.insertBefore(judging,actions);
  }
  board.append(row);
 });
}
async function loadDatabase(){const r=await emitAck('host:database:get');if(!r.ok){toast(r.error);show(role==='database'?'home':'hostView');return;}databaseQuestions=r.questions;introMediaSlots=(Array.isArray(r.introMedia)?r.introMedia:[]).slice(0,16);while(introMediaSlots.length<16)introMediaSlots.push(null);speedQuestionSlots=(Array.isArray(r.speedQuestions)?r.speedQuestions:[]).slice(0,4);while(speedQuestionSlots.length<4)speedQuestionSlots.push({prompt:'',answer:'',media:null});speedQuestionSlots.forEach(slot=>{slot.answer||='';});obstacleCourse=r.obstacleCourse||{rows:Array.from({length:4},()=>({answer:'',question:''})),keyword:'',fullAnswer:''};obstacleCourse.rows=Array.from({length:4},(_,index)=>obstacleCourse.rows?.[index]||{answer:'',question:''});finishRounds=Array.from({length:4},(_,round)=>Array.from({length:7},(_,index)=>r.finishRounds?.[round]?.[index]||{question:'',answer:''}));renderIntroMediaSlots();renderObstacleCourse();renderFinishRounds();renderSpeedQuestionSlots();renderSpeedQuestionSelect();renderDatabase();refreshSpotlightControls(latest);syncHostOpeningAnswer(latest);}
function renderFinishRounds(){
 const container=$('databaseFinishRounds');
 container.replaceChildren();
 for(let round=0;round<4;round++){
  const section=document.createElement('section');
  section.className='database-finish-sheet';
  const table=document.createElement('table');
  table.className='database-finish-table';
  const columns=document.createElement('colgroup');
  for(const columnClass of ['finish-points-column','finish-question-column','finish-answer-column']){
   const column=document.createElement('col');column.className=columnClass;columns.append(column);
  }
  table.append(columns);
  const head=document.createElement('thead'),titleRow=document.createElement('tr'),title=document.createElement('th');
  title.colSpan=3;title.textContent=`Về đích ${round+1}`;titleRow.append(title);head.append(titleRow);table.append(head);
  const body=document.createElement('tbody');
  for(let index=0;index<7;index++){
   const row=document.createElement('tr');
   if(index===0||index===3||index===6){
    const points=document.createElement('th');
    points.scope='rowgroup';points.rowSpan=index===0||index===3?3:1;points.textContent=index===0?'20':index===3?'30':'40';
    row.append(points);
   }
   const entry=finishRounds[round][index]||{question:'',answer:''};
   for(const [field,label] of [['question','câu hỏi'],['answer','đáp án']]){
    const cell=document.createElement('td'),input=document.createElement('textarea');
    input.rows=1;input.maxLength=5000;input.value=entry[field]||'';
    input.setAttribute('aria-label',`Về đích ${round+1}, ${label} (${index+1})`);
    input.addEventListener('change',()=>saveFinishRoundEntry(round,index,{question:row.querySelector('[aria-label*="câu hỏi"]')?.value||'',answer:row.querySelector('[aria-label*="đáp án"]')?.value||''}));
    cell.append(input);row.append(cell);
   }
   body.append(row);
  }
  table.append(body);section.append(table);container.append(section);
 }
}
async function saveFinishRoundEntry(round,index,entry){
 const result=await emitAck('host:database:finish-round:update',{round,index,...entry});
 if(!result.ok){toast(result.error);await loadDatabase();return;}
 finishRounds=result.finishRounds;
}
function splitGraphemes(value){
 if(typeof Intl.Segmenter==='function')return [...new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(value)].map(item=>item.segment);
 return Array.from(value);
}
function readObstacleAnswerCells(rowElement){return [...rowElement.querySelectorAll('.obstacle-answer-grid input')].map(input=>input.value);}
function readObstacleAnswer(rowElement){return readObstacleAnswerCells(rowElement).join('');}
function obstacleCharacterCount(value){return splitGraphemes(value).filter(character=>!/\s/u.test(character)).length;}
function updateObstacleLetterCount(rowElement){rowElement.querySelector('.obstacle-letter-count').textContent=String(obstacleCharacterCount(readObstacleAnswer(rowElement)));}
function renderObstacleCourse(){
 obstacleCourse.rows.forEach((row,index)=>{
  const element=$('databaseObstacleCourse').querySelector(`[data-obstacle-row="${index}"]`);
  const cells=Array.isArray(row.answerCells)?row.answerCells:splitGraphemes(row.answer||'');
  element.querySelectorAll('.obstacle-answer-grid input').forEach((input,cellIndex)=>{input.value=cells[cellIndex]||'';});
  element.querySelector('.obstacle-question').value=row.question||'';
  updateObstacleLetterCount(element);
 });
 $('databaseObstacleCourse').querySelector('.obstacle-keyword').value=obstacleCourse.keyword||'';
 $('databaseObstacleCourse').querySelector('.obstacle-keyword-question').value=obstacleCourse.keywordQuestion||'';
 updateObstacleKeywordCount();
 $('databaseObstacleCourse').querySelector('.obstacle-full-answer').value=obstacleCourse.fullAnswer||'';
 updateObstacleFullAnswerCount();
 renderHostObstacleBoard();
 renderObstacleCourseMedia();
}
function renderObstacleCourseMedia(file){
 const media=obstacleCourse.media;
 $('obstacleMediaName').textContent=media?media.name:'Tối đa 10 MB';
 $('obstacleMediaButton').textContent=media?'XÓA MEDIA':'CHỌN MEDIA';
 renderDatabaseMediaPreview($('obstacleMediaPreview'),{
  media,placeholder:'Media VCNV',file,
  loadMedia:()=>emitAck('host:database:obstacle-media:get')
 });
}
function updateObstacleKeywordCount(){
 $('databaseObstacleCourse').querySelector('.obstacle-keyword-count').textContent=String(obstacleCharacterCount($('databaseObstacleCourse').querySelector('.obstacle-keyword').value));
}
function updateObstacleFullAnswerCount(){
 $('databaseObstacleCourse').querySelector('.obstacle-full-answer-count').textContent=String(obstacleCharacterCount($('databaseObstacleCourse').querySelector('.obstacle-full-answer').value));
}
async function saveObstacleCourse(update){
 const result=await emitAck('host:database:obstacle-course:update',update);
 if(!result.ok){toast(result.error);await loadDatabase();return;}
 obstacleCourse=result.obstacleCourse;
 renderHostObstacleBoard();
}
function renderSpeedQuestionSlots(){
 speedQuestionSlots.forEach((slot,index)=>{
  const card=$('speedQuestionSlots').querySelector(`[data-speed-slot="${index}"]`);
  card.querySelector('.database-speed-prompt').value=slot.prompt||'';
  card.querySelector('.database-speed-answer').value=slot.answer||'';
  renderSpeedMediaPreview(index);
 });
}
function renderSpeedMediaPreview(index,file){
 const card=$('speedQuestionSlots').querySelector(`[data-speed-slot="${index}"]`),preview=card.querySelector('.database-speed-preview'),media=speedQuestionSlots[index].media;
 card.querySelector('.database-speed-filename').textContent=media?media.name:'Tối đa 10 MB';
 renderDatabaseMediaPreview(preview,{
  media,placeholder:'Ảnh',file,
  loadMedia:()=>emitAck('host:database:speed-media:get',{slot:index})
 });
}
let correctButtonTimer;
function syncCorrectButtons(){
 clearTimeout(correctButtonTimer);
 if(role!=='host'||!latest)return;
 const now=displayNow();
 const openingWait=latest.openingCorrectUntil-now;
 const finishWait=latest.finishCorrectUntil-now;
 $('openingAnswerCorrect').disabled=$('openingAnswerIncorrect').disabled||openingScorePending||openingWait>0;
 $('finishCorrect').disabled=finishScorePending||finishWait>0;
 const nextWait=Math.min(openingWait>0?openingWait:Infinity,finishWait>0?finishWait:Infinity);
 if(Number.isFinite(nextWait))correctButtonTimer=setTimeout(syncCorrectButtons,Math.ceil(nextWait));
}
function refreshSpotlightControls(state){
 if(role!=='host')return;
 const rounds=['Thí sinh 1','Thí sinh 2','Thí sinh 3','Thí sinh 4','Lượt chung'].filter(round=>
  databaseQuestions.some(question=>question.round===round&&typeof question.prompt==='string'&&question.prompt.trim())
 );
 const roundSelect=$('spotlightRound'),playerSelect=$('spotlightPlayer');
 const roundOptions=[['',rounds.length?'Chọn lượt thi…':'Chưa có lượt trong Database'],...rounds.map(round=>[round,round])];
 if(roundSelect.options.length!==roundOptions.length||roundOptions.some(([value,label],index)=>roundSelect.options[index]?.value!==value||roundSelect.options[index]?.textContent!==label)){
  roundSelect.replaceChildren(...roundOptions.map(([value,label])=>{const option=document.createElement('option');option.value=value;option.textContent=label;return option;}));
 }
 const players=state&&Array.isArray(state.players)?state.players:[];
 const playerOptions=[['','Không chọn thí sinh'],...players.map(player=>[player.id,`${player.name} · ${player.team}`])];
 if(playerSelect.options.length!==playerOptions.length||playerOptions.some(([value,label],index)=>playerSelect.options[index]?.value!==value||playerSelect.options[index]?.textContent!==label)){
  playerSelect.replaceChildren(...playerOptions.map(([value,label])=>{const option=document.createElement('option');option.value=value;option.textContent=label;return option;}));
 }
 roundSelect.value=state&&rounds.includes(state.spotlightRound)?state.spotlightRound:'';
 playerSelect.value=state&&players.some(player=>player.id===state.spotlightPlayerId)?state.spotlightPlayerId:'';
 const judgingDisabled=!playerSelect.value||Boolean(state?.openingSelectionResetPending)||Boolean(state?.reactionJudgingUntil&&state?.openingStartArmed&&state?.openingQuestionRound==='Lượt chung');
 $('openingAnswerIncorrect').disabled=judgingDisabled;
 syncCorrectButtons();
 syncOpeningLaunchButtons(state);
}
async function saveSpotlightSelection(){
 if(role!=='host')return;
 syncOpeningLaunchButtons();
 const result=await emitAck('host:spotlight',{round:$('spotlightRound').value,playerId:$('spotlightPlayer').value});
 if(!result.ok){toast(result.error);refreshSpotlightControls(latest);}
}
function renderDatabase(){
 const container=$('databaseQuestions');
 container.replaceChildren();
 $('clearDatabase').disabled=false;
 const rounds=[
  {name:'Thí sinh 1',title:'Lượt thí sinh 1',startRow:4},
  {name:'Thí sinh 2',title:'Lượt thí sinh 2',startRow:26},
  {name:'Thí sinh 3',title:'Lượt thí sinh 3',startRow:48},
  {name:'Thí sinh 4',title:'Lượt thí sinh 4',startRow:70},
  {name:'Lượt chung',title:'Lượt chung',startRow:92},
  {name:'Câu hỏi phụ',title:'CÂU HỎI PHỤ',startRow:1}
 ];
 rounds.forEach(round=>{
  const section=document.createElement('section');
  section.className='database-round-sheet';
  const title=document.createElement('h2');
  if(round.name==='Câu hỏi phụ')title.textContent=round.title;
  else title.innerHTML=`KHỞI ĐỘNG<br>${round.title}`;
  section.append(title);
  const table=document.createElement('table');
  table.className='database-table';
  const thead=document.createElement('thead'),headerRow=document.createElement('tr');
  for(const label of ['Câu','Nội dung','Đáp án']){
   const th=document.createElement('th');th.scope='col';th.textContent=label;headerRow.append(th);
  }
  thead.append(headerRow);table.append(thead);
  const body=document.createElement('tbody');
  const questions=databaseQuestions.filter(question=>question.round===round.name);
  const rows=Array(20).fill(null);
  const unmappedQuestions=[];
  questions.forEach(question=>{
   const sourceIndex=Number.isInteger(question.sourceRow)?question.sourceRow-round.startRow:-1;
   if(sourceIndex>=0&&sourceIndex<20&&!rows[sourceIndex])rows[sourceIndex]=question;
   else unmappedQuestions.push(question);
  });
  unmappedQuestions.forEach(question=>{const emptyIndex=rows.findIndex(item=>!item);if(emptyIndex>=0)rows[emptyIndex]=question;});
  rows.forEach((question,index)=>{
   const row=document.createElement('tr');
   const number=document.createElement('th');number.scope='row';number.textContent=String(index+1);row.append(number);
   const promptCell=document.createElement('td'),prompt=document.createElement('textarea');
   prompt.rows=2;prompt.maxLength=5000;prompt.value=question?.prompt||'';prompt.setAttribute('aria-label',`${round.title}, câu ${index+1}`);
   promptCell.append(prompt);
   const answerCell=document.createElement('td'),answer=document.createElement('textarea');
   answer.rows=2;answer.maxLength=5000;answer.value=question?.answer||'';answer.setAttribute('aria-label',`${round.title}, đáp án câu ${index+1}`);
   answerCell.append(answer);row.append(promptCell,answerCell);body.append(row);
   const persist=()=>saveRoundQuestion(round,index,question,prompt.value,answer.value);
   prompt.addEventListener('change',persist);
   answer.addEventListener('change',persist);
  });
  table.append(body);section.append(table);container.append(section);
 });
}
async function saveRoundQuestion(round,index,existing,prompt,answer){
 if(!prompt.trim()){
  if(existing){
   const result=await emitAck('host:database:delete',{id:existing.id});
   if(!result.ok)return toast(result.error);
   databaseQuestions=result.questions;renderDatabase();refreshSpotlightControls(latest);syncHostOpeningAnswer(latest);
  }else if(answer.trim())toast('Nhập nội dung câu hỏi trước khi lưu đáp án.');
  return;
 }
 const question={...(existing||{}),round:round.name,prompt,answer,notes:existing?.notes||'',points:existing?.points||0,sourceSheet:existing?.sourceSheet||(round.name==='Câu hỏi phụ'?'Câu hỏi phụ':'Khởi Động'),sourceRow:existing?.sourceRow||round.startRow+index};
 const result=existing
  ?await emitAck('host:database:update',{id:existing.id,question})
  :await emitAck('host:database:add',{question});
 if(!result.ok)return toast(result.error);
 databaseQuestions=result.questions;
 if(!existing)renderDatabase();
 refreshSpotlightControls(latest);syncHostOpeningAnswer(latest);
}
function formatClock(ms){const total=Math.max(0,Math.ceil(ms/1000));return `${String(Math.floor(total/60)).padStart(2,'0')}:${String(total%60).padStart(2,'0')}`;}
function independentTimeRemaining(timer,now){return timer.running?Math.max(0,Math.min(timer.remainingMs,timer.deadline-now)):timer.remainingMs;}
function setPlayerAnswerEnabled(enabled){
 const input=$('answerInput');
 if(input.disabled===!enabled)return;
 input.disabled=!enabled;
 $('submitAnswer').disabled=!enabled;
 $('answerMessage').textContent=enabled?'Bạn có thể gửi nhiều câu trả lời cho đến khi hết giờ. Nhấn Enter để gửi nhanh (Shift + Enter để xuống dòng).':'Chờ Host bắt đầu hoặc tiếp tục thời gian trả lời...';
 $('answerMessage').className='muted';
 if(enabled)input.focus();
}
function updateIndependentTimer(){
 const timer=latest?.independentTimer;
 if(!timer)return;
 const now=displayNow();
 const remaining=independentTimeRemaining(timer,now);
 const clock=formatClock(remaining);
 $('hostIndependentDisplay').textContent=clock;
 $('mcIndependentDisplay').textContent=clock;
 $('projectorIndependentDisplay').textContent=clock;
 $('independentReset').disabled=timer.running&&remaining>0;
 if(latest.roundMode==='speed'){
  syncSpeedMediaPlayback(now);
  if(role==='player'){
   const ready=speedMediaLoad?.id===latest.speedQuestion?.id&&speedMediaLoad?.report===`${socket.id}:ready`;
   const canAnswer=Boolean(playerConnected()&&ready&&timer.running&&now>=timer.startedAt&&remaining>0);
   setPlayerAnswerEnabled(canAnswer);
  }
 }else if(role==='player'&&remaining<=0){
  $('answerInput').disabled=true;
  $('submitAnswer').disabled=true;
 }
}
function updateProjectorQuestionProgress(now=displayNow()){
 const opening=latest?.roundMode==='opening';
 const timer=opening?latest.openingQuestionTimer:latest?.finishQuestionTimer;
 const supported=opening?timer?.duration===60:latest?.roundMode==='finish'&&[15,20,30].includes(timer?.duration)&&!latest.finishStealPending;
 const bonus=latest?.roundMode==='bonus'&&(latest.bonusArmed||latest.bonusStarted);
 const bonusTimer=bonus?{
  duration:15,
  deadline:latest.deadline,
  running:latest.bonusStarted&&latest.status==='playing'&&!latest.reactionJudgingUntil&&!(latest.buzzerOpensAt>now),
  remainingMs:latest.bonusRemainingMs
 }:null;
 syncProjectorProgress($('projectorFinishProgress'),role==='projector'?(bonusTimer||(supported?timer:null)):null,now);
 const obstacleTimer=latest?.independentTimer;
 const obstacle=role==='projector'&&latest?.roundMode==='obstacle'&&obstacleTimer?.duration===15&&Boolean(obstacleTimer.startedAt);
 syncProjectorProgress($('projectorObstacleProgress'),obstacle?obstacleTimer:null,now);
 const speed=role==='projector'&&latest?.roundMode==='speed'&&[20,30,40].includes(obstacleTimer?.duration)&&Boolean(obstacleTimer.startedAt)&&now>=obstacleTimer.startedAt;
 syncProjectorProgress($('projectorSpeedProgress'),speed?obstacleTimer:null,now);
}
function syncProjectorProgress(bar,timer,now){
 if(!bar)return;
 bar.classList.toggle('hidden',!timer);
 const fill=bar.firstElementChild;
 const cancel=()=>fill.getAnimations().filter(animation=>animation.id==='finish-progress-fill').forEach(animation=>animation.cancel());
 if(!timer){cancel();delete bar.dataset.deadline;return;}
 const duration=timer.duration*1000;
 const running=Boolean(timer.deadline)&&timer.running!==false;
 const remaining=Math.max(0,Math.min(duration,running?timer.deadline-now:timer.remainingMs??0));
 const key=running?String(timer.deadline):'paused:'+remaining;
 bar.classList.toggle('is-complete',remaining<=0);
 bar.classList.toggle('is-paused',!running&&remaining>0);
 if(bar.dataset.deadline===key)return;
 cancel();bar.dataset.deadline=key;
 const progress=1-remaining/duration;
 fill.style.width=(progress*100)+'%';
 if(running&&remaining>0){
  const animation=fill.animate([{width:(progress*100)+'%'},{width:'100%'}],{duration:remaining,easing:'linear',fill:'forwards'});
  animation.id='finish-progress-fill';
  animation.onfinish=()=>{if(bar.dataset.deadline===key)bar.classList.add('is-complete');};
 }
}
function updateTimer(){
 clearInterval(tickHandle);
 const paint=()=>{
  if(!latest){$('hostTimer').textContent='--';$('playerTimer').textContent='--';$('projectorQuestionTimerBox').classList.add('hidden');$('projectorQuestionTimer').textContent='';return;}
  const now=displayNow();
  const countdownDeadline=latest.buzzerCountdownDeadline||(latest.buzzerWindowId&&latest.buzzerOpensAt>now?latest.buzzerOpensAt:null);
  const buzzerActive=Boolean(latest.deadline&&['playing','won','locked'].includes(latest.status));
  const buzzerDeadline=countdownDeadline|| (buzzerActive?latest.deadline:null);
  const buzzerSeconds=buzzerDeadline?(countdownDeadline?Math.max(1,Math.ceil((buzzerDeadline-now)/1000)):Math.max(0,Math.ceil((buzzerDeadline-now)/1000))):null;
  const openingSeconds=latest.openingDeadline?Math.max(0,Math.ceil((latest.openingDeadline-now)/1000)):null;
  const showOpeningTimer=!countdownDeadline&&openingSeconds!==null;
  if(role==='projector'){
   updateProjectorQuestionProgress(now);
   const independentTimer=latest.independentTimer;
   const obstacleSeconds=independentTimer?.deadline&&independentTimer.running?Math.max(0,Math.ceil((independentTimer.deadline-now)/1000)):Math.max(0,Math.ceil((independentTimer?.remainingMs||0)/1000));
   const showObstacleTimer=latest.roundMode==='obstacle'&&independentTimer?.duration===15&&Boolean(independentTimer.startedAt)&&obstacleSeconds>0&&$('projectorObstacleProgress').classList.contains('hidden');
   const showSpeedTimer=latest.roundMode==='speed'&&[20,30,40].includes(independentTimer?.duration)&&Boolean(independentTimer.startedAt)&&now>=independentTimer.startedAt&&obstacleSeconds>0&&$('projectorSpeedProgress').classList.contains('hidden');
   const showProjectorTimer=latest.roundMode!=='bonus'&&showOpeningTimer&&openingSeconds>0&&$('projectorFinishProgress').classList.contains('hidden');
   $('projectorQuestionTimerBox').classList.toggle('hidden',!showProjectorTimer);
   $('projectorQuestionTimer').textContent=showProjectorTimer?String(openingSeconds):'';
   $('projectorObstacleQuestionTimerBox').classList.toggle('hidden',!showObstacleTimer);
   $('projectorObstacleQuestionTimer').textContent=showObstacleTimer?String(obstacleSeconds):'';
   $('projectorSpeedQuestionTimerBox').classList.toggle('hidden',!showSpeedTimer);
   $('projectorSpeedQuestionTimer').textContent=showSpeedTimer?String(obstacleSeconds):'';
  }
  if(role==='mc')$('playerTimer').textContent=showOpeningTimer?`${openingSeconds}s`:buzzerSeconds===null?'--':`${buzzerSeconds}s`;
  if(role==='player'){
   const firstBuzzerId=fastestBuzzerId(latest.buzzes);
   const wonByPlayer=latest.buzzerAlwaysOpen?firstBuzzerId===myId:latest.winnerId===myId;
   const winnerSeconds=latest.winnerCountdownDeadline&&wonByPlayer?Math.max(0,Math.ceil((latest.winnerCountdownDeadline-now)/1000)):null;
   const buzzLabel=buzzButton.querySelector('span');
   const me=latest.players.find(player=>player.id===myId);
   const obstacle=latest.roundMode==='obstacle';
   const defaultBuzzLabel=obstacle?'TRẢ LỜI CHƯỚNG NGẠI VẬT':'BẤM CHUÔNG';
   const pending=me?.reactionBuzzPending||Boolean(reactionBuzzSubmission&&reactionBuzzSubmission.windowId===latest.buzzerWindowId);
   if(buzzLabel)buzzLabel.textContent=pending?'ĐANG XÉT':obstacle&&me?.obstacleBuzzed?'ĐÃ BẤM':countdownDeadline?String(buzzerSeconds):winnerSeconds!==null?String(winnerSeconds):defaultBuzzLabel;
   const answerTimer=latest.independentTimer;
   let playerSeconds=showOpeningTimer?openingSeconds:null;
   if(answerTimer&&['obstacle','speed'].includes(latest.roundMode))playerSeconds=Math.ceil(independentTimeRemaining(answerTimer,now)/1000);
   else if(latest.roundMode==='bonus')playerSeconds=latest.reactionJudgingUntil?Math.ceil(latest.bonusRemainingMs/1000):buzzerSeconds??Math.ceil(latest.bonusRemainingMs/1000);
   else if(playerSeconds===null&&!latest.olympiaUi)playerSeconds=buzzerSeconds;
   $('playerTimer').textContent=playerSeconds===null?'--':`${playerSeconds}s`;
  }
  if(role==='host'){
   $('startRoundDelayed').disabled=Boolean(countdownDeadline);
   if(countdownDeadline){
    $('hostTimer').textContent=`${buzzerSeconds}s`;
    $('hostStatus').textContent=`CHUÔNG MỞ SAU ${buzzerSeconds}s`;
    $('hostStatus').className='status';
   }else if(latest.reactionJudgingUntil){
    $('hostStatus').textContent='ĐANG XÉT CHUÔNG';
    $('hostStatus').className='status live';
    if(latest.roundMode==='bonus')$('hostTimer').textContent=`${Math.ceil(latest.bonusRemainingMs/1000)}s`;
    else if(buzzerActive)$('hostTimer').textContent=`${buzzerSeconds}s`;
   }else if(openingSeconds!==null)$('hostTimer').textContent=`${openingSeconds}s`;
   else if(buzzerActive)$('hostTimer').textContent=`${buzzerSeconds}s`;
   else if(latest.roundMode==='bonus')$('hostTimer').textContent=`${Math.ceil(latest.bonusRemainingMs/1000)}s`;
   else $('hostTimer').textContent='--';
   if(!countdownDeadline&&!latest.reactionJudgingUntil&&(latest.status==='playing'||(latest.roundMode==='obstacle'&&latest.buzzerWindowId))){$('hostStatus').textContent='CHUÔNG ĐANG MỞ';$('hostStatus').className='status live';}
  }
  if(buzzerActive&&!countdownDeadline&&buzzerSeconds===0&&role==='player'){
   if(latest.roundMode!=='obstacle'){buzzButton.disabled=true;buzzButton.classList.remove('ready');}
   if(latest.roundMode!=='speed'){$('answerInput').disabled=true;$('submitAnswer').disabled=true;}
  }
 };
 paint();
 if(latest&&(latest.buzzerCountdownDeadline||(latest.buzzerWindowId&&latest.buzzerOpensAt>displayNow())||latest.reactionJudgingUntil||latest.winnerCountdownDeadline||latest.openingDeadline||latest.independentTimer?.running||(latest.deadline&&['playing','won','locked'].includes(latest.status))))tickHandle=setInterval(paint,100);
}
function resumeHostSession(session,connectionId){
 if(!socket.connected||socket.id!==connectionId||hostSession!==session||(role&&role!=='host'))return;
 socket.timeout(5000).emit('host:rejoin',session,(error,result)=>{
  if(!socket.connected||socket.id!==connectionId||hostSession!==session)return;
  if(error){
   setTimeout(()=>resumeHostSession(session,connectionId),1000);
   return;
  }
  if(!result?.ok){
   leaveHostSession(result?.error||'Không nhận được phản hồi từ máy chủ.');
   return;
  }
  showHostSession(result);
 });
}
function resumePlayerSession(session,connectionId){
 if(!socket.connected||socket.id!==connectionId||playerSession!==session||(role&&role!=='player'))return;
 socket.timeout(5000).emit('player:resume',session,(error,result)=>{
  if(!socket.connected||socket.id!==connectionId||playerSession!==session)return;
  if(error){
   setTimeout(()=>resumePlayerSession(session,connectionId),1000);
   return;
  }
  if(!result.ok){
   leavePlayerSession(session.code);
   toast(result.error);
   return;
  }
  showPlayerSession(result);
 });
}
socket.on('room:update',render);
let mcPassword=null;
$('hostMcMessage').addEventListener('keydown',async event=>{
 if(event.key!=='Enter'||event.isComposing||event.repeat)return;
 event.preventDefault();
 const input=event.currentTarget;
 const draft=input.value;
 if(input.readOnly||!draft.trim())return;
 if(role!=='host'||!socket.connected||hostConnectionId!==socket.id)return toast('Đang kết nối lại vào phòng Host.');
 input.readOnly=true;
 try{
  const result=await socket.timeout(5000).emitWithAck('host:mc:message',{message:draft.trim()});
  if(result.ok)input.value='';
  else toast(result.error);
 }catch{
  toast('Chưa nhận được xác nhận gửi tin tới MC.');
 }finally{
  input.readOnly=false;
 }
});
function renderMcView(state){
 renderPlayerQuestion(state);
 renderBuzzes(state.buzzes);
 const showSubmissions=['obstacle','speed'].includes(state.roundMode);
 $('mcSubmissionsPanel').classList.toggle('hidden',!showSubmissions);
 $('playerStatus').textContent={waiting:'ĐANG CHỜ',playing:'CHUÔNG ĐANG MỞ',won:'ĐÃ CÓ NGƯỜI BẤM',locked:'ĐÃ KHÓA',timeout:'HẾT THỜI GIAN'}[state.status]||state.status;
 $('playerStatus').className='status '+(state.status==='playing'?'live':state.status==='won'?'won':'');
 const fastestId=state.buzzerAlwaysOpen?fastestBuzzerId(state.buzzes):state.winnerId;
 const players=scoreboardPlayers(state);
 $('playerScoreboard').replaceChildren(...players.map(player=>scoreRow(player,false,player.id===fastestId)));
 applyFinishSelectedClass($('playerScoreboard'),players);
 if(!showSubmissions)return;
 const submissions=players.filter(player=>player.latestAnswer)
  .sort((a,b)=>a.latestAnswer.elapsedMs-b.latestAnswer.elapsedMs);
 const list=$('mcSubmissions');
 list.replaceChildren();
 if(!submissions.length){
  list.textContent='Chưa có câu trả lời.';
  return;
 }
 for(const player of submissions){
  const card=document.createElement('article');
  card.className='answercard';
  const heading=document.createElement('div');
  heading.className='answercardtop';
  const name=document.createElement('strong');
  name.textContent=player.name;
  const time=document.createElement('time');
  time.textContent=formatElapsed(player.latestAnswer.elapsedMs);
  heading.append(name,time);
  const answer=document.createElement('p');
  answer.textContent=player.latestAnswer.answer;
  card.append(heading,answer);
  list.append(card);
 }
}
async function joinMc(password){
 const button=$('joinMc'),error=$('mcJoinError');
 if(button.disabled)return;
 if(!socket.connected){error.textContent='Đang chờ kết nối máy chủ.';return;}
 button.disabled=true;
 error.textContent='';
 let result;
 try{
  result=await socket.timeout(5000).emitWithAck('mc:join',{code:new URLSearchParams(location.search).get('mc'),password});
 }catch{
  error.textContent='Không nhận được phản hồi từ máy chủ. Hãy thử lại.';
  return;
 }finally{
  button.disabled=false;
 }
 if(!result.ok){
  mcPassword=null;
  error.textContent=result.error;
  return;
 }
 mcPassword=password;
 role='mc';
 mcObstacleAnswers=result.obstacleAnswers??null;
 roomCode=result.state.code;
 $('mcPassword').value='';
 $('playerRoomCode').textContent=roomCode;
 $('playerIdentity').textContent='MC';
 $('mcAnswerPanel').classList.remove('hidden');
 $('mcMessageInfo').append($('playerStatus'),$('playerIdentity'),$('playerRoomCode'),$('playerTimer'));
 $('mcMessageRow').classList.remove('hidden');
 $('playerScorePanel').classList.remove('hidden');
 $('mcAnswer').textContent=result.answer;
 $('mcMessage').textContent=result.message||'';
 show('playerView');
 render(result.state);
}
$('mcJoinForm').addEventListener('submit',event=>{
 event.preventDefault();
 const context=audioCtx||(audioCtx=new AudioContext());
 context.resume().catch(()=>{});
 joinMc($('mcPassword').value);
});
socket.on('mc:answer',answer=>{if(role==='mc')$('mcAnswer').textContent=answer;});
socket.on('mc:message',message=>{
 if(role!=='mc')return;
 $('mcMessage').textContent=message;
 const panel=$('mcMessagePanel');
 for(const animation of panel.getAnimations())animation.cancel();
 const panelColor=getComputedStyle(panel).backgroundColor;
 panel.animate([{backgroundColor:panelColor},{backgroundColor:'#b00000',offset:.25},{backgroundColor:panelColor,offset:.65},{backgroundColor:panelColor}],{duration:1000,iterations:3});
 if(audioCtx?.state!=='running')return;
 const start=audioCtx.currentTime;
 for(let repeat=0;repeat<3;repeat++){
  playMcChime(start+repeat);
 }
});
function playMcChime(start){
 for(const [frequency,delay] of [[880,0],[1174.66,.16]]){
  const tone=audioCtx.createOscillator();
  const gain=audioCtx.createGain();
  const time=start+delay;
  tone.type='sine';
  tone.frequency.value=frequency;
  gain.gain.setValueAtTime(.001,time);
  gain.gain.exponentialRampToValueAtTime(.18,time+.015);
  gain.gain.exponentialRampToValueAtTime(.001,time+.32);
  tone.connect(gain);
  gain.connect(audioCtx.destination);
  tone.onended=()=>{tone.disconnect();gain.disconnect();};
  tone.start(time);
  tone.stop(time+.33);
 }
}
function leaveProjectorSession(){
 projectorSession=null;
 $('projectorModeLabel').append(projectorMode);
 stopAllProjectorSfx();
 clearSpeedMedia();
 hideProjectorIntroMedia();
 hideProjectorMcName();
 hideProjectorCredits();
 hideProjectorSpeedAnswer();
 closeProjectorVideoOverlay();
 $('projectorObstaclePicture').querySelector('video')?.pause();
 if($('answerRevealDialog').open)$('answerRevealDialog').close();
 hideProjectorFinishStartGraphic();
 projectorOpeningPresentationActive=false;
 projectorFinishPresentationActive=false;
 bonusPresentationActive=false;
 projectorOpeningMusicKey=null;
 summaryPresentationKey=null;
 role=null;
 roomCode=null;
 latest=null;
 activeRoundMedia=null;
 document.body.classList.remove('projector-green-screen','projector-obs-stream-screen','projector-answer-reveal');
 $('projectorView').classList.remove('projector-obstacle-overlay-question');
 updateTimer();
 show('projectorSetup');
}
function prepareObsPlayback(){
 // Browser permissions must be requested during the form's user gesture.
 try{
  resumeProjectorAudio().catch(error=>console.warn('Không thể khởi động âm thanh máy chiếu:',error));
 }catch(error){
  console.warn('Không thể khởi động âm thanh máy chiếu:',error);
 }
 if(document.fullscreenElement||!document.fullscreenEnabled)return null;
 return document.documentElement.requestFullscreen().catch(error=>{
  console.warn('Không thể bật toàn màn hình:',error);
 });
}
function joinProjector(credentials,autoStart=false){
 const button=$('joinProjector'),error=$('projectorJoinError');
 if(!socket.connected){error.textContent='Đang chờ kết nối máy chủ.';return;}
 const connectionId=socket.id;
 button.disabled=true;
 error.textContent='';
 const fullscreenRequest=autoStart?prepareObsPlayback():null;
 socket.timeout(5000).emit('projector:join',credentials,(timeout,result)=>{
  button.disabled=false;
  if(autoStart&&(timeout||!result?.ok||socket.id!==connectionId)){
   if(fullscreenRequest)fullscreenRequest.then(()=>{
    if(!projectorSession&&document.fullscreenElement===document.documentElement)document.exitFullscreen().catch(()=>{});
   });
   audioCtx?.suspend().catch(()=>{});
  }
  if(socket.id!==connectionId)return;
  if(timeout){
   if(projectorSession===credentials){
    setTimeout(()=>{
     if(socket.id===connectionId&&projectorSession===credentials)joinProjector(credentials);
    },1000);
   }else error.textContent='Không nhận được phản hồi từ máy chủ. Hãy thử lại.';
   return;
  }
  if(!result?.ok){
   if(projectorSession)leaveProjectorSession();
   error.textContent=result?.error||'Không nhận được phản hồi từ máy chủ.';
   return;
  }
  role='projector';
  roomCode=result.state.code;
  projectorSession={code:roomCode,password:credentials.password};
  $('projectorRoomCode').value=roomCode;
  $('projectorPassword').value='';
  $('projectorControls').prepend(projectorMode);
  show('projectorView');
  render(result.state);
  if(autoStart)unlockProjectorAudio({silent:true});
  loadProjectorMcName();
 });
}
$('projectorJoinForm').addEventListener('submit',event=>{
 event.preventDefault();
 if(!$('joinProjector').disabled)joinProjector({
  code:$('projectorRoomCode').value,
  password:$('projectorPassword').value
 },projectorMode.value==='transparent');
});
if(isProjectorPage){
 if(location.pathname!==projectorPath||location.search||location.hash)history.replaceState(null,'',projectorPath);
 show('projectorSetup');
 $('projectorRoomCode').focus();
}
socket.on('connect',async()=>{
 syncServerClock();
 if(isProjectorPage){
  if(projectorSession)joinProjector(projectorSession);
  return;
 }
 const params=new URLSearchParams(location.search);
 if(params.has('mc')){
  show('mcSetup');
  if(mcPassword)await joinMc(mcPassword);
  return;
 }
 const playerCode=params.get('room')?.trim().toUpperCase();
 if(hostSession&&(role==='host'||(!role&&!playerCode))){
  resumeHostSession(hostSession,socket.id);
  return;
 }
 if((!role||role==='player')&&playerSession&&(!playerCode||playerSession.code===playerCode||role==='player')){
  resumePlayerSession(playerSession,socket.id);
  return;
 }
 if(playerCode){$('joinCode').value=playerCode;show('playerSetup');}
});
setInterval(syncServerClock,30000);
socket.on('disconnect',()=>{
 serverClockSynchronized=false;
 if(role==='mc'){
  clearSpeedMedia();
  role=null;
  latest=null;
  mcObstacleAnswers=null;
  activeRoundMedia=null;
  $('mcAnswer').textContent='';
  $('mcMessage').textContent='';
  show('mcSetup');
 }
 if(role==='host'){
  hostConnectionId=null;
  hostPlayerPings.clear();
  for(const player of latest?.players||[]){
   const label=$(`hostPlayerPing-${player.id}`);
   if(label)updateHostPlayerPingLabel(label,player);
  }
  if(latest)renderHostSpeedReadiness(latest);
 }
 if(role==='player'){
  playerConnectionId=null;
  playerPresentation=null;
  closeProjectorVideoOverlay();
  buzzPointerPress=null;
  buzzKeyboardPress=null;
  clearTimeout(reactionOpenTimer);reactionOpenTimer=null;
  reactionBuzzSubmission=null;
  buzzButton.disabled=true;
  buzzButton.classList.remove('ready');
  $('submitAnswer').disabled=true;
 }
 toast('Mất kết nối máy chủ. Đang thử kết nối lại…');
});

let summaryPresentationKey=null,summaryTimer=null,summaryMusicSource=null,summaryGeneration=0;
function clearProjectorSummary(){
 clearTimeout(summaryTimer);summaryTimer=null;summaryGeneration++;
 if(summaryMusicSource){try{summaryMusicSource.stop();}catch{}summaryMusicSource.disconnect();summaryMusicSource=null;}
}
function syncProjectorSummary(state){
 const presentation=state.roundMode==='summary'?state.summaryPresentation:null;
 const key=presentation?.startedAt??null;
 if(key===summaryPresentationKey)return;
 clearProjectorSummary();summaryPresentationKey=key;
 const boxes=document.querySelector('.projector-summary');
 boxes.classList.remove('is-entering','is-exiting');boxes.classList.add('is-hidden');
 const name=document.querySelector('.projector-summary-name'),score=document.querySelector('.projector-summary-score');
 name.textContent='';score.textContent='';
 if(!presentation)return;
 const generation=summaryGeneration;
 loadProjectorAudio('summary').catch(error=>toast('Không tải được nhạc tổng kết: '+error.message));
 let musicStarted=false,animationPhase='hidden';
 const tick=()=>{
  if(generation!==summaryGeneration)return;
  const elapsed=displayNow()-presentation.startedAt;
  const exitAt=presentation.players.length*3000;
  const phase=elapsed<0||!presentation.players.length||elapsed>=exitAt+800?'hidden':elapsed<800?'entering':elapsed<exitAt?'visible':'exiting';
  if(phase!==animationPhase){
   animationPhase=phase;
   boxes.classList.remove('is-hidden','is-entering','is-exiting');
   boxes.style.animationDelay=phase==='entering'?(-elapsed)+'ms':phase==='exiting'?(-(elapsed-exitAt))+'ms':'0ms';
   if(phase!=='visible')boxes.classList.add('is-'+phase);
  }
  if(elapsed>=0){
   const players=presentation.players;
   const player=players[Math.min(players.length-1,Math.floor(elapsed/3000))];
   name.textContent=latest?.players.find(item=>item.id===player?.id)?.name??player?.name??'';score.textContent=player?String(player.score):'';
   if(!musicStarted&&projectorAudioReady&&projectorAudioBuffers.has('summary')&&audioCtx.state==='running'){
    musicStarted=true;
    const buffer=projectorAudioBuffers.get('summary'),offset=elapsed/1000;
    if(offset<buffer.duration){const source=audioCtx.createBufferSource();source.buffer=buffer;source.connect(getProjectorOutput());summaryMusicSource=source;source.start(0,offset);}
   }
  }
  if(elapsed<exitAt+800)summaryTimer=setTimeout(tick,25);
 };
 tick();
}

for(const [id,slot] of [['playVidVD1',5],['playVidVD2',6]]){
 $(id).onclick=async()=>{const result=await emitAck('host:overlay:play',{slot});if(!result.ok)toast(result.error);};
}
$('closeVideo').onclick=async()=>{const result=await emitAck('host:overlay:close');if(!result.ok)toast(result.error);};
$('allVidInPlayers').onclick=async()=>{
 const result=await emitAck('host:overlay:all-videos');
 if(!result.ok)return toast(result.error);
 if(result.enabled){
  toast('Cảnh báo: AllVidInPlayers tốn thêm băng thông vì mỗi máy thí sinh sẽ tải riêng các video Intro và Chờ.',5000);
 }
};
$('soundInPlayers').onclick=async()=>{const result=await emitAck('host:overlay:player-sound');if(!result.ok)toast(result.error);};
let playerPresentation=null, presentationYouTube=null, youtubeIframeApi=null;
function loadYouTubeIframeApi(){
 if(window.YT?.Player)return Promise.resolve(window.YT);
 if(!youtubeIframeApi)youtubeIframeApi=new Promise((resolve,reject)=>{
  window.onYouTubeIframeAPIReady=()=>resolve(window.YT);
  const script=document.createElement('script');
  script.src='https://www.youtube.com/iframe_api';
  script.onerror=()=>{youtubeIframeApi=null;script.remove();reject(new Error('Không tải được trình phát YouTube.'));};
  document.head.append(script);
 });
 return youtubeIframeApi;
}
function clearPresentationMedia(container){
 if(container.querySelector('iframe')){
  presentationYouTube?.destroy();
  presentationYouTube=null;
 }
 const media=container.querySelector('video,img');
 if(media instanceof HTMLVideoElement)media.pause();
 if(media?.src.startsWith('blob:'))URL.revokeObjectURL(media.src);
 container.replaceChildren();
}
function clearProjectorVideoOverlay(){
 const dialog=$('projectorVideoOverlay');
 const content=$('projectorVideoOverlayContent');
 if(dialog.dataset.kind==='speed'&&speedMediaLoad?.element){
  const video=speedMediaLoad.element;
  video.muted=true;
  $('questionDisplayMedia').append(video);
 }
 if(dialog.dataset.kind==='obstacle'){
  const picture=$('playerObstaclePicture');
  const video=picture.querySelector('video');
  if(video)video.muted=true;
  $('playerObstacleBoard').querySelector('.player-obstacle-picture-slot').append(picture);
 }
 clearPresentationMedia(content);
 delete dialog.dataset.kind;
 delete dialog.dataset.playbackId;
}
function closeProjectorVideoOverlay(){
 clearProjectorVideoOverlay();
 const overlay=$('projectorVideoOverlay');
 if($('projectorCredits').parentElement===overlay)hideProjectorCredits();
 if(overlay.open)overlay.close();
}
$('projectorVideoOverlay').addEventListener('cancel',event=>event.preventDefault());
socket.on('projector:overlay:close',()=>{if(role==='projector')closeProjectorVideoOverlay();});
socket.on('player:overlay:close',()=>{
 if(role!=='player')return;
 playerPresentation=null;
 syncPlayerVideo();
});
function playPlayerOverlayVideo(video){
 video.play().catch(error=>{
  if(!$('projectorVideoOverlayContent').contains(video)||error.name==='AbortError')return;
  if(error.name!=='NotAllowedError'){toast(error.message);return;}
  const button=showOverlayPlayButton($('projectorVideoOverlayContent'),()=>playPlayerOverlayVideo(video));
  video.addEventListener('playing',()=>button.remove(),{once:true});
 });
}
function showOverlayPlayButton(content,play){
 const existingButton=content.querySelector('button');
 if(existingButton)return existingButton;
 const button=document.createElement('button');
 button.type='button';
 button.className='primary';
 button.textContent='Phát video';
 button.onclick=play;
 content.append(button);
 return button;
}
function presentationEnded(media){
 if(role==='projector')socket.emit('projector:video:ended',{playbackId:media.playbackId});
 if(role==='player'&&playerPresentation===media){
  playerPresentation=null;
  syncPlayerVideo();
 }
}
function showPresentationMedia(content,media){
 const player=role==='player';
 const position=()=>media.startedAt==null?0:Math.max(0,(displayNow()-media.startedAt)/1000);
 function reportStart(){
  if(player||media.startedAt!==null)return;
  media.startedAt=displayNow();
  socket.emit('projector:video:started',{playbackId:media.playbackId});
 }
 if(media.youtubeId){
  const iframe=createYouTubePlayer(media.youtubeId);
  const url=new URL(iframe.src);
  url.searchParams.set('enablejsapi','1');
  url.searchParams.set('origin',window.location.origin);
  if(player){
   url.searchParams.set('mute','1');
   url.searchParams.set('disablekb','1');
   iframe.tabIndex=-1;
   iframe.classList.add('player-overlay-youtube');
  }
  iframe.src=url.href;
  content.append(iframe);
  loadYouTubeIframeApi().then(YT=>{
   if(!iframe.isConnected)return;
   presentationYouTube=new YT.Player(iframe,{events:{
    onReady:({target})=>{
     if(!iframe.isConnected)return;
     if(player){
      if(latest.playerOverlaySound)target.unMute();
      else target.mute();
     }else target.setVolume(Math.round(projectorVolume*100));
     if(position()>1)target.seekTo(position(),true);
     target.playVideo();
    },
    onAutoplayBlocked:({target})=>{
     if(player&&iframe.isConnected)showOverlayPlayButton(content,()=>target.playVideo());
    },
    onStateChange:({data})=>{
     if(!iframe.isConnected)return;
     if(data===YT.PlayerState.PLAYING){
      reportStart();
      content.querySelector('button')?.remove();
     }
     if(data===YT.PlayerState.ENDED)presentationEnded(media);
    }
   }});
  }).catch(error=>{if(iframe.isConnected)toast(error.message);});
  return;
 }
 const element=document.createElement(media.type.startsWith('video/')?'video':'img');
 element.src=media.src||URL.createObjectURL(new Blob([media.data],{type:media.type}));
 content.append(element);
 if(element instanceof HTMLVideoElement){
  element.preload='auto';
  element.playsInline=true;
  element.muted=player&&!latest.playerOverlaySound;
  element.volume=player?1:projectorVolume;
  element.addEventListener('playing',reportStart,{once:true});
  element.addEventListener('ended',()=>presentationEnded(media),{once:true});
  element.addEventListener('loadedmetadata',()=>{
   if(!element.isConnected)return;
   const offset=position();
   if(offset>=element.duration)return presentationEnded(media);
   if(offset>.25)element.currentTime=offset;
   if(player)playPlayerOverlayVideo(element);
   else element.play().catch(error=>{if(element.isConnected)toast(error.message);});
  },{once:true});
 }else element.alt=media.name||'Media';
}
function syncPlayerVideo(){
 const dialog=$('projectorVideoOverlay'),content=$('projectorVideoOverlayContent');
 const visible=!latest.projectorAnswersVisible;
 const presentation=visible&&playerPresentation;
 const roundVideo=visible&&latest.allVidInPlayers&&!presentation;
 const speed=roundVideo&&latest.roundMode==='speed'&&!latest.speedQuestion?.answerVisible&&
  speedMediaLoad?.playing&&!speedMediaLoad.element.ended;
 const obstacle=roundVideo&&latest.roundMode==='obstacle'&&latest.obstacleStarted&&
  latest.obstaclePictureOpen&&activeRoundMedia?.type?.startsWith('video/');
 const kind=presentation?'presentation':speed?'speed':obstacle?'obstacle':'';
 if(!kind){
  if(dialog.open)closeProjectorVideoOverlay();
  return;
 }
 const playbackId=presentation?.playbackId;
 if(dialog.dataset.kind!==kind||dialog.dataset.playbackId!==playbackId){
  clearProjectorVideoOverlay();
  dialog.dataset.kind=kind;
  if(presentation){
   dialog.dataset.playbackId=playbackId;
   showPresentationMedia(content,presentation);
  }else if(speed){
   content.append(speedMediaLoad.element);
  }else{
   content.append($('playerObstaclePicture'));
  }
  if(!dialog.open)dialog.showModal();
 }
 const video=content.querySelector('video');
 if(obstacle&&video){
  const fit=()=>video.parentElement?.style.setProperty('--video-ratio',video.videoWidth/video.videoHeight);
  if(video.videoWidth)fit();
  else video.onloadedmetadata=fit;
 }
 const muted=!latest.playerOverlaySound;
 if(video&&video.muted!==muted){
  video.muted=muted;
  if(video.paused&&!video.ended)playPlayerOverlayVideo(video);
 }
 if(presentationYouTube?.isMuted&&presentationYouTube.isMuted()!==muted){
  if(muted)presentationYouTube.mute();
  else presentationYouTube.unMute();
 }
}
socket.on('projector:overlay:media',media=>{
 if(role!=='projector')return;
 hideProjectorCredits();
 clearProjectorVideoOverlay();
 showPresentationMedia($('projectorVideoOverlayContent'),media);
 if(!$('projectorVideoOverlay').open)$('projectorVideoOverlay').showModal();
});
socket.on('player:overlay:media',media=>{
 if(role!=='player')return;
 playerPresentation=media;
 syncPlayerVideo();
});

$('olympiaUi').onclick=async()=>{
 if(!socket.connected||hostConnectionId!==socket.id)return toast('Đang kết nối lại vào phòng Host.');
 const button=$('olympiaUi');
 button.disabled=true;
 try{
  const result=await socket.timeout(5000).emitWithAck('host:olympia-ui:toggle',{});
  if(!result.ok)toast(result.error);
 }catch{toast('Không nhận được phản hồi khi đổi giao diện.');}
 finally{button.disabled=false;}
};

function setPlayerScoreboardVisible(visible){
 const button=$('togglePlayerScoreboard');
 $('playerScorePanel').classList.toggle('hidden',!visible);
 button.setAttribute('aria-expanded',String(visible));
 button.textContent=visible?'Ẩn bảng điểm':'Hiện bảng điểm';
}
$('togglePlayerScoreboard').onclick=()=>{
 setPlayerScoreboardVisible($('playerScorePanel').classList.contains('hidden'));
 requestAnimationFrame(fitPlayerQuestion);
};

function syncPlayerFullscreenButton(){
 const active=Boolean(document.fullscreenElement);
 const button=$('togglePlayerFullscreen');
 button.textContent=active?'Tắt toàn màn hình':'Bật toàn màn hình';
 button.setAttribute('aria-pressed',String(active));
 if(role==='player')requestAnimationFrame(fitPlayerQuestion);
}
$('togglePlayerFullscreen').onclick=async()=>{
 try{
  if(document.fullscreenElement)await document.exitFullscreen();
  else await document.documentElement.requestFullscreen();
 }catch(error){toast('Không thể chuyển chế độ toàn màn hình trên trình duyệt này.');}
 syncPlayerFullscreenButton();
};
document.addEventListener('fullscreenchange',syncPlayerFullscreenButton);
syncPlayerFullscreenButton();
