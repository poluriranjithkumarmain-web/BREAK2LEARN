import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {createScrewJackAssembly} from './screw_jack.js?v=20261130-bearing-ball-set';
import {ASSEMBLY_BY_ID} from './assembly_library/registry.js';
import {buildAssemblyFromSpec, fetchAssemblySpec} from './assembly_library/shared/framework.js';
import {ASSEMBLY_TRAINING, chooseRaycastOccurrenceCandidate, getDisassemblySelectionDecision, isTrainingStepComplete} from './assembly_library/training_sequences.js?v=20261118-five-assembly-library';
import {auditAssemblyInteractions, buildConstrainedPath, buildRemovalPath, projectPointToPath, threadMotionForTravel} from './assembly_library/shared/mechanical_interactions.js';
import {OBJLoader} from 'three/addons/loaders/OBJLoader.js';
import {STLLoader} from 'three/addons/loaders/STLLoader.js';
import {GestureEngine, GESTURE_CATALOG} from './gesture_engine.js?v=20261118-low-latency-gesture';
import {createGestureActions} from './gesture_actions.js';
import {ModelStore} from './model_store.js';
import {createOneEuroFilter2D, isNewerTrackingSequence, mapHandLandmarkToViewport, normalizeViewportPath, orientViewportPathForOrigin, projectViewportDeltaToPath, setCursorScreenPosition, viewportPathAvailableScale} from './hand_viewport.js';
import {chooseReliableCursorRateImprovement, evaluateHandGpuTrialWindow, HAND_BENCHMARK_SAMPLE_COUNT, HAND_BENCHMARK_WARMUP_FRAMES, HAND_GPU_TRIAL_NO_HAND_STREAK_LIMIT, HAND_TRACKING_DELEGATES, HAND_TRACKING_PROFILES, handInputDimensions, normalizeHandTrackingConfig, singleHandGpuOptimizationConfigs, summarizeHandBenchmarkSamples} from './hand_tracking_benchmark.js?v=20261129-single-hand-gpu-v1';

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const CAD_API = 'http://127.0.0.1:8765';
const MAX_UPLOAD_BYTES = 250 * 1024 * 1024;
const GROUND_PLANE_Y = 0;
const DEBUG_LOGGING_ENABLED = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('debug') === '1';
const CURSOR_TEST_ENABLED = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('cursorTest') === '1';
const CURSOR_DIAGNOSTICS_ENABLED = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('cursorDiagnostics') === '1';
let CURSOR_TEST_ACTIVE=CURSOR_TEST_ENABLED;
function cursorDiagnosticsActive() { return CURSOR_DIAGNOSTICS_ENABLED||CURSOR_TEST_ACTIVE; }
const CURSOR_DIAGNOSTIC_SAMPLE_LIMIT = 90;
const MEDIAPIPE_VERSION = '0.10.35';
const HAND_INFERENCE_INTERVAL_MS = 1000 / 30;
const CURSOR_READOUT_INTERVAL_MS = 100;
const HAND_INFERENCE_CONFIG_KEY='break2learn-v5-hand-inference-config-v1';
const HAND_CURSOR_SENSITIVITY_KEY='break2learn-v5-hand-cursor-sensitivity-v1';
const HAND_CURSOR_SENSITIVITY_PRESETS=Object.freeze({low:1.6,normal:1,high:.8});
const handCursorFilter=createOneEuroFilter2D({minCutoff:3.5,beta:.8,derivativeCutoff:1,maxGapMs:450});
function loadHandCursorSensitivity() {
  try {
    const value=localStorage.getItem(HAND_CURSOR_SENSITIVITY_KEY);
    return Object.hasOwn(HAND_CURSOR_SENSITIVITY_PRESETS,value)?value:'low';
  } catch { return 'low'; }
}
const HAND_LANDMARKER_MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
const MEDIAPIPE_SOURCES = [
  {name: 'unpkg', bundle: `https://unpkg.com/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}/vision_bundle.mjs`, wasm: `https://unpkg.com/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}/wasm`},
  {name: 'jsDelivr', bundle: `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}/vision_bundle.mjs`, wasm: `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}/wasm`}
];
function loadHandInferenceConfig() {
  try { return normalizeHandTrackingConfig(JSON.parse(localStorage.getItem(HAND_INFERENCE_CONFIG_KEY)||'{}')); }
  catch { return normalizeHandTrackingConfig(); }
}
function persistHandInferenceConfig(config) {
  const normalized=normalizeHandTrackingConfig(config);
  try { localStorage.setItem(HAND_INFERENCE_CONFIG_KEY,JSON.stringify(normalized)); } catch {}
  return normalized;
}
function handProfileForConfig(config) {
  return HAND_TRACKING_PROFILES.find(profile=>profile.id===config?.profileId)||HAND_TRACKING_PROFILES[0];
}
const GESTURE_SETTINGS_KEY = 'break2learn-v5-gesture-calibration-v1';
const DEFAULT_GESTURE_SETTINGS = {
  gestureSensitivity:.9, pinchDetectionSensitivity:1, pinchActivationThreshold:.32, pinchReleaseThreshold:.44,
  confidenceThreshold:.74, activationMs:420, smoothing:.55, dragSmoothing:.58, cooldown:750,
  movementSensitivity:.7, dragSpeed:.55, cameraOrbitSensitivity:.55, freeOrbitSensitivity:.38,
  cameraPanSensitivity:.55, zoomSensitivity:.55, rotationSensitivity:.5, slideSensitivity:.5,
  doublePinchWindowMs:650, palmHoldMs:950, pointingHoldMs:1050, threeFingerHoldMs:700,
  handPreference:'any', enabledGestures:Object.fromEntries(GESTURE_CATALOG.map(item=>[item.name,true]))
};
const GESTURE_SETTING_RANGES = {
  gestureSensitivity:[.55,1.35], movementSensitivity:[.35,1.5], pinchDetectionSensitivity:[.55,1.35],
  pinchActivationThreshold:[.12,.48], pinchReleaseThreshold:[.16,.64], dragSpeed:[.2,1.5],
  cameraOrbitSensitivity:[.2,1.3], freeOrbitSensitivity:[.1,1.2], cameraPanSensitivity:[.2,1.5],
  zoomSensitivity:[.2,1.5], rotationSensitivity:[.2,1.5], slideSensitivity:[.2,1.5],
  activationMs:[120,1000], confidenceThreshold:[.45,.92], dragSmoothing:[0,.9], smoothing:[0,.9],
  cooldown:[250,2500], doublePinchWindowMs:[300,1200]
};
function normalizeGestureSettings(source={}) {
  const incoming=source && typeof source==='object' ? source : {};
  const settings={...DEFAULT_GESTURE_SETTINGS,...incoming,
    enabledGestures:{...DEFAULT_GESTURE_SETTINGS.enabledGestures,...(incoming.enabledGestures||{})}};
  for (const [key,[min,max]] of Object.entries(GESTURE_SETTING_RANGES)) {
    const value=Number(settings[key]); settings[key]=Number.isFinite(value)?THREE.MathUtils.clamp(value,min,max):DEFAULT_GESTURE_SETTINGS[key];
  }
  settings.pinchReleaseThreshold=Math.max(settings.pinchActivationThreshold+.025,settings.pinchReleaseThreshold);
  settings.pinchReleaseThreshold=Math.min(.64,settings.pinchReleaseThreshold);
  if (!['any','left','right'].includes(settings.handPreference)) settings.handPreference='any';
  return settings;
}
const GESTURE_SETTING_CONTROLS = [
  {key:'gestureSensitivity',label:'Recognition sensitivity',min:.55,max:1.35,step:.05},
  {key:'movementSensitivity',label:'Overall gesture sensitivity (movement)',min:.35,max:1.5,step:.05},
  {key:'pinchDetectionSensitivity',label:'Pinch detection sensitivity',min:.55,max:1.35,step:.05},
  {key:'dragSpeed',label:'Pinch and drag speed',min:.2,max:1.5,step:.05},
  {key:'cameraOrbitSensitivity',label:'Camera orbit sensitivity (swipe)',min:.2,max:1.3,step:.05},
  {key:'freeOrbitSensitivity',label:'Free 360° orbit sensitivity',min:.1,max:1.2,step:.05},
  {key:'cameraPanSensitivity',label:'Camera pan sensitivity',min:.2,max:1.5,step:.05},
  {key:'zoomSensitivity',label:'Camera zoom sensitivity',min:.2,max:1.5,step:.05},
  {key:'rotationSensitivity',label:'Mechanical rotation sensitivity',min:.2,max:1.5,step:.05},
  {key:'slideSensitivity',label:'Sliding component sensitivity',min:.2,max:1.5,step:.05},
  {key:'activationMs',label:'Gesture activation delay',min:120,max:1000,step:20},
  {key:'confidenceThreshold',label:'Gesture confidence threshold',min:.45,max:.92,step:.01},
  {key:'dragSmoothing',label:'Component drag smoothing',min:0,max:.9,step:.05},
  {key:'pinchActivationThreshold',label:'Pinch activation distance (palm widths)',min:.12,max:.48,step:.01},
  {key:'pinchReleaseThreshold',label:'Pinch release distance (palm widths)',min:.16,max:.64,step:.01},
  {key:'smoothing',label:'Landmark smoothing',min:0,max:.9,step:.05},
  {key:'cooldown',label:'Gesture cooldown',min:250,max:2500,step:50},
  {key:'doublePinchWindowMs',label:'Double-pinch window',min:300,max:1200,step:50},
  {key:'handPreference',label:'Preferred hand',type:'select'}
];
function formatGestureSetting(key,value) {
  if (key==='handPreference') return value==='any'?'Either hand':value[0].toUpperCase()+value.slice(1);
  if (['activationMs','cooldown','doublePinchWindowMs'].includes(key)) return `${Math.round(value)} ms`;
  if (key==='confidenceThreshold') return `${Math.round(value*100)}%`;
  if (['pinchActivationThreshold','pinchReleaseThreshold'].includes(key)) return `${Number(value).toFixed(2)} palm widths`;
  return `${Number(value).toFixed(2)}×`;
}
function renderGestureSettingControls(hostId) {
  const host=$('#'+hostId); if (!host) return;
  host.replaceChildren();
  for (const spec of GESTURE_SETTING_CONTROLS) {
    const label=document.createElement('label'); label.textContent=spec.label;
    if (spec.type==='select') {
      const select=document.createElement('select'); select.dataset.gestureSetting=spec.key;
      for (const [value,name] of [['any','Either hand'],['left','Left hand'],['right','Right hand']]) {
        const option=document.createElement('option'); option.value=value; option.textContent=name; select.appendChild(option);
      }
      label.appendChild(select);
    } else {
      const input=document.createElement('input'); input.type='range'; input.min=String(spec.min); input.max=String(spec.max); input.step=String(spec.step); input.dataset.gestureSetting=spec.key;
      const output=document.createElement('b'); output.dataset.gestureSettingValue=spec.key;
      label.append(input,output);
    }
    host.appendChild(label);
  }
}
function syncGestureSettingControls() {
  for (const input of $$('[data-gesture-setting]')) {
    const key=input.dataset.gestureSetting, value=S.gestureSettings[key];
    if (value==null) continue;
    input.value=String(value);
    for (const output of $$(`[data-gesture-setting-value="${key}"]`)) output.textContent=formatGestureSetting(key,value);
  }
}
function updateGestureSettingFromControl(event) {
  const input=event.target.closest('[data-gesture-setting]'); if (!input) return;
  const key=input.dataset.gestureSetting, value=input.tagName==='SELECT'?input.value:Number(input.value);
  if (key==='handPreference') { S.primaryHand=null; S.primaryHandedness=null; S.primaryHandIndex=0; }
  applyGestureSettings({[key]:value});
}
function resetGestureSettings() {
  S.gestureSettings=normalizeGestureSettings();
  S.sensitivity=S.gestureSettings.movementSensitivity; S.smoothing=S.gestureSettings.smoothing; S.cooldown=S.gestureSettings.cooldown;
  engine?.setOptions({...S.gestureSettings,sensitivity:S.sensitivity}); persistGestureSettings(); syncGestureSettingControls();
  renderGestureCatalog(); refreshGestureLessonStatuses(); setAction('Gesture calibration reset to defaults');
}
function loadGestureSettings() {
  try {
    const saved=JSON.parse(localStorage.getItem(GESTURE_SETTINGS_KEY)||'{}')||{};
    const migrated={...saved};
    if (!Number.isFinite(migrated.pinchDetectionSensitivity) && Number.isFinite(migrated.pinchSensitivity)) {
      migrated.pinchDetectionSensitivity=migrated.pinchSensitivity/.30;
    }
    delete migrated.pinchSensitivity;
    const previousPinchDefaults=migrated.pinchDetectionSensitivity===.9
      && migrated.pinchActivationThreshold===.24 && migrated.pinchReleaseThreshold===.37;
    if (previousPinchDefaults) {
      migrated.pinchDetectionSensitivity=DEFAULT_GESTURE_SETTINGS.pinchDetectionSensitivity;
      migrated.pinchActivationThreshold=DEFAULT_GESTURE_SETTINGS.pinchActivationThreshold;
      migrated.pinchReleaseThreshold=DEFAULT_GESTURE_SETTINGS.pinchReleaseThreshold;
    }
    return normalizeGestureSettings(migrated);
  } catch { return normalizeGestureSettings(); }
}
const savedGestureSettings=loadGestureSettings();
const S = {
  modelName: '', modelRoot: null, components: [], componentById: new Map(),
  selectedId: null, selectionHelper: null, separated: new Set(), exploded: false, suppressPracticeAutoSelect:false, lastPinchSelectionFailure:'', selectionTrace:null, selectionTraceSequence:0,
  mechanismController: null, motionController: null, hierarchyNodes: [], gridHelper: null, modelUpAxis: 'Y',
  assemblyId: null, assemblySpec: null, assemblyMode: 'learn', assemblyStepIndex: 0, trainingDirection:'assemble', trainingSteps:[], practicePlaced: new Set(), interactionById:new Map(),
  screwJackDiagnostics: null, screwJackAssemblyData: null, screwJackExplodedData: null,
  section: false, sectionPlane: null, stream: null, cameraOn: false, cameraBusy: false,
  cameraStatus: 'CAMERA OFF', cameraDot: 'off', cameraGeneration: 0, trackingOn: false, trackingBusy: false,
  handWorker: null, handWorkerInitReject: null, handInferencePending: false,
  handInferenceConfig:loadHandInferenceConfig(), handBenchmark:null, handGpuTrial:null,
  lastVideoTime: -1, lastInferenceStartedAt: -Infinity, lastInferenceTimestamp: 0, lastFrameObservedAt: null,
  handFrameSequence: 0, lastAppliedHandFrame: 0, trackingGeneration: 0,
  trackingTimer: null, trackingResultTimer: null, pendingHandResultFrame: null, trackingFrameCallbackId: null,
  lastInferenceMs: null, lastInferenceRoundTripMs: null, lastGestureProcessMs: null,
  handInferenceHz: 0, handInferenceTimes: [], handResultTimes: [], handResultAgeSamples: [], lastHandResultAgeMs: null, lastHandResultAgeSource: 'unavailable', lastInferenceInputWidth: 0, lastInferenceInputHeight: 0, lastInferenceDelegate: 'CPU', lastHandFrameWidth: 0, lastHandFrameHeight: 0,
  lastLandmarks: [], primaryHand: null, primaryHandedness: null, primaryHandIndex: 0,
  smoothedCursor: null, mediaPipeSource: '',
  sensitivity: savedGestureSettings.movementSensitivity, smoothing: savedGestureSettings.smoothing, cooldown: savedGestureSettings.cooldown,
  gestureSettings:savedGestureSettings, gestureHistory:[], lastStudioGesture:'', lastStudioActionGesture:'',
  lastGestureAction:{name:'NONE',status:'NOT RUN',detail:'No gesture action has run yet'}, lastActionMessage:'Waiting for interaction',
  palmMotionRaf:null, palmMotionActive:false, palmMotionDirection:1,
  handMove: null,
  cursorTestMode:CURSOR_TEST_ENABLED?'mouse':null, cursorTestRange:.7, cursorTestSensitivity:1,
  handCursorSensitivity:loadHandCursorSensitivity(), handCursorSensitivityPivot:null, filteredCursorLandmark:null,
  cursorTestSource:'none', cursorPositionTimes:[], lastCursorPosition:null, lastCursorPositionAt:null,
  videoFrameTimes:[], lastVideoFrameMetadata:null, videoFrameCallbackId:null, cursorTestLongTasks:[],
  cursorTestObserver:null, cursorTestMetricsTimer:null,
  cameraSnapshot: null, explodeCameraState:null, practiceCameraState:null, modelBasePosition: null, originalBounds: null, lastRaycastHit: null, lastRaycastComponentId:null, lastHandViewport:null, trackingError: false,
  currentRecordId: null, currentBackendModelId: null, modelFormat: '', modelBaseQuaternion: null, modelBaseScale: null, verifiedGestureActions: new Set(), nxDependencyFiles: []
};
const DASHBOARD_SECTIONS = {
  'Explore': {title: 'Explore Lab', message: 'Understand an assembly by interacting with its parts.'},
  'Learn': {title: 'Learn Gestures', message: 'Practise supported gestures with live hand tracking. No 3D model is required.'},
  'Import': {title: 'Model Input', message: 'Load a supported model or reopen one saved in this browser.', panelTitle: 'Import a model', panelMessage: 'Browser geometry formats load directly. STEP and STP files are sent for conversion; native PRT files can be uploaded but are not translated yet.', action: 'Choose a model', actionType: 'choose-model'},
  'NX / CAD': {title: 'Engineering File', message: 'Check the local CAD bridge before importing engineering files.', panelTitle: 'Local CAD bridge', panelMessage: 'Use the bridge for STEP/STP conversion or to store an original PRT file. Native PRT translation is not available yet.', action: 'Choose an engineering file', actionType: 'choose-model'},
  'Image': {title: 'Image Recognition', message: 'Image recognition is not available yet.', panelTitle: 'Image recognition is coming soon', panelMessage: 'This section does not analyze images or create model geometry yet. Import a supported 3D model to continue in Explore Lab.'},
  '3 Views': {title: '3 Views Reconstruction', message: 'Three-view reconstruction is not available yet.', panelTitle: 'Three-view reconstruction is coming soon', panelMessage: 'This section does not create geometry from drawings yet. Existing imported models remain available in the 3D workspace.'},
  'Gestures': {title: 'Learn Gestures', message: 'Practice hand gestures with live camera feedback. No model is needed.'},
  'Settings': {title: 'Preferences', message: 'Adjust recognition, movement, timing, pinch thresholds, and smoothing.', panelTitle: 'Gesture preferences', panelMessage: 'These controls update the live recognizer and movement actions immediately, and are saved in this browser.', action: 'Open gesture settings', actionType: 'settings'}
};
let scene, camera, renderer, controls, raycaster, pointer, engine, actions, renderRaf = null;
let freeOrbitActive=false;
const cursorTimingSamples=[];
const renderTimingSamples=[];
let lastCursorDiagnosticsMs=null;
let cursorMappingSelfTestResult=null;
let lastRenderStartedAt=null;
const LEARNABLE_GESTURES = GESTURE_CATALOG.map(item=>item.name);
const GESTURE_DISPLAY_NAMES = Object.fromEntries(GESTURE_CATALOG.map(item=>[item.name,item.name.toLowerCase().replace(/\b\w/g,c=>c.toUpperCase())]));
GESTURE_DISPLAY_NAMES['FINGER UP']='Finger Up'; GESTURE_DISPLAY_NAMES['FINGER DOWN']='Finger Down';
GESTURE_DISPLAY_NAMES['FREE 360 ORBIT']='Free 360° Orbit';
const GESTURE_ACTION_GUIDANCE = Object.fromEntries(GESTURE_CATALOG.map(item=>[item.name,item.pose]));
let learningSession = null;
const modelStore = new ModelStore();
const libraryReady = modelStore.open();

function setText(selector, value) {
  const node = $(selector);
  const text = value == null ? '' : String(value);
  if (node && node.textContent !== text) node.textContent = text;
}
function catalogGestureName(name) {
  if (name==='FINGER UP' || name==='FINGER DOWN') return 'FINGER UP/DOWN';
  if (name==='SWIPE LEFT' || name==='SWIPE RIGHT' || name==='HAND SWIPE LEFT' || name==='HAND SWIPE RIGHT') return 'HAND SWIPE';
  return name;
}
function persistGestureSettings() {
  try { localStorage.setItem(GESTURE_SETTINGS_KEY, JSON.stringify(S.gestureSettings)); }
  catch (error) { console.warn('Gesture calibration could not be saved in this browser:', error); }
}
function applyGestureSettings(updates) {
  S.gestureSettings=normalizeGestureSettings({...S.gestureSettings,...updates,enabledGestures:{...S.gestureSettings.enabledGestures,...(updates.enabledGestures||{})}});
  S.sensitivity=S.gestureSettings.movementSensitivity; S.smoothing=S.gestureSettings.smoothing; S.cooldown=S.gestureSettings.cooldown;
  engine?.setOptions({...S.gestureSettings,sensitivity:S.sensitivity}); persistGestureSettings(); syncGestureSettingControls();
  renderGestureCatalog();
}
function renderGestureHistory() {
  const list=$('#gestureHistory'); if (!list) return;
  list.replaceChildren();
  if (!S.gestureHistory.length) {
    const empty=document.createElement('li'); empty.className='studio-history-empty'; empty.textContent='No gesture activations recorded in this session.'; list.appendChild(empty); return;
  }
  for (const item of S.gestureHistory) {
    const row=document.createElement('li');
    const time=document.createElement('time'); time.textContent=item.time;
    const name=document.createElement('b'); name.textContent=item.name;
    const detail=document.createElement('span'); detail.textContent=`${item.confidence}% landmark fit · ${item.action}`;
    row.append(time,name,detail); list.appendChild(row);
  }
}
function updateGestureStudio(update) {
  if (!update) return;
  setText('#studioHandCount',String(update.handCount ?? 0));
  setText('#studioLandmarkCount',update.handCount ? `${update.handCount*21} (${update.handCount} × 21)` : '0');
  setText('#studioHandedness',S.primaryHandedness ? S.primaryHandedness[0].toUpperCase()+S.primaryHandedness.slice(1) : '—');
  const recognized=update.stableGesture || update.detectedGesture || '';
  setText('#studioGesture',recognized && recognized!=='NO GESTURE' ? recognized : 'NONE');
  setText('#studioConfidence',recognized && recognized!=='NO GESTURE' ? `${Math.round((update.confidence||0)*100)}%` : '—');
  setText('#studioActivation',update.stable ? 'ACTIVE' : update.detectedGesture && update.detectedGesture!=='NO GESTURE' ? 'STABILIZING' : 'IDLE');
  const orbitStatus=engine?.freeOrbitStarted ? 'ACTIVE' : update.detectedGesture==='FREE 360 ORBIT' ? 'STABILIZING' : 'IDLE';
  setText('#studioFreeOrbit',orbitStatus);
  $('#studioFreeOrbit')?.classList.toggle('active',orbitStatus==='ACTIVE');
  setText('#studioRecognitionFeedback',update.action || (S.trackingOn?'Waiting for a supported pose':'Start the camera and hand tracking to see live landmarks.'));
  const appliedName=catalogGestureName(update.stableGesture || update.detectedGesture || '');
  const actionAppliedNow=Boolean(appliedName && appliedName!=='NO GESTURE' && update.actionApplied===true && S.lastStudioActionGesture!==appliedName);
  if (actionAppliedNow) {
    const name=appliedName;
    S.gestureHistory.unshift({time:new Date().toLocaleTimeString(),name,confidence:Math.round((update.confidence||0)*100),action:update.action||'Action applied'});
    S.gestureHistory=S.gestureHistory.slice(0,12); renderGestureHistory();
    S.lastStudioActionGesture=name;
  }
  if (!update.stable) S.lastStudioActionGesture='';
  S.lastStudioGesture=update.stable ? update.stableGesture : '';
  setText('#practiceConfidence',recognized && recognized!=='NO GESTURE' ? `${Math.round((update.confidence||0)*100)}% landmark fit` : '—');
  setText('#practiceDelay',update.activationDelayMs==null?'—':`${Math.round(update.activationDelayMs)} ms`);
  if (learningSession && actionAppliedNow && appliedName!==learningSession.target) {
    learningSession.nonTargetActivations++;
    setText('#practiceNonTarget',String(learningSession.nonTargetActivations));
  }
}
function renderGestureCatalog() {
  const host=$('#gestureCatalog'); if (!host) return;
  host.replaceChildren();
  for (const [index,gesture] of GESTURE_CATALOG.entries()) {
    const card=document.createElement('article'); card.className='gesture-studio-card'; card.dataset.gesture=gesture.name;
    const heading=document.createElement('div'); heading.className='gesture-studio-card-heading';
    const number=document.createElement('span'); number.className='gesture-number'; number.textContent=String(index+1);
    const title=document.createElement('h3'); title.textContent=GESTURE_DISPLAY_NAMES[gesture.name]||gesture.name;
    const status=document.createElement('small'); status.dataset.gestureStatus=gesture.name;
    status.className=S.verifiedGestureActions.has(gesture.name)?'ready':'pending';
    status.textContent=S.verifiedGestureActions.has(gesture.name)?'LIVE ACTION OBSERVED':'NOT OBSERVED';
    heading.append(number,title,status);
    const pose=document.createElement('p'); pose.textContent=gesture.pose;
    const action=document.createElement('b'); action.className='gesture-studio-action'; action.textContent=gesture.action;
    const controls=document.createElement('div'); controls.className='gesture-studio-card-controls';
    const label=document.createElement('label'); label.className='gesture-enabled-toggle';
    const checkbox=document.createElement('input'); checkbox.type='checkbox'; checkbox.dataset.gestureEnabled=gesture.name; checkbox.checked=S.gestureSettings.enabledGestures[gesture.name]!==false;
    const enabledText=document.createElement('span'); enabledText.textContent=checkbox.checked?'Enabled':'Disabled';
    checkbox.addEventListener('change',()=>{enabledText.textContent=checkbox.checked?'Enabled':'Disabled';applyGestureSettings({enabledGestures:{[gesture.name]:checkbox.checked}});});
    label.append(checkbox,enabledText);
    const practice=document.createElement('button'); practice.type='button'; practice.dataset.gesturePractice=gesture.name;
    practice.textContent='Practice live'; practice.disabled=!checkbox.checked;
    controls.append(label,practice); card.append(heading,pose,action,controls); host.appendChild(card);
  }
}
function showError(message) { const box = $('#viewportError'); box.textContent = message; box.hidden = false; }
function clearError() { const box = $('#viewportError'); box.hidden = true; box.textContent = ''; }
function setAction(message) { S.lastActionMessage=String(message || ''); setText('#viewerAction', message); setText('#trackAction', message); setText('#learningGestureAction',message||'Show your hand to interact'); if ($('#gestureDebug')) updateInteractionDebug(); }
function updateMetrics() {
  setText('#metricParts', String(S.components.length));
  setText('#metricSeparated', String(S.separated.size));
  setText('#metricFormat', S.modelFormat || '—');
  setText('#metricHand', S.cameraOn ? 'ON' : 'OFF');
  const mode = $('.nav-item.active')?.dataset.mode || '—';
  setText('#modeReadout', mode.toUpperCase()); setText('#metricMode', mode);
  updateHandInferenceReadout();
}

function updateHandInferenceReadout() {
  const delegate=S.lastInferenceDelegate||S.handInferenceConfig.delegate;
  const handsLabel=S.handInferenceConfig.numHands===1?'one hand demo':'two hands';
  const config=`${handProfileForConfig(S.handInferenceConfig).label} · ${delegate} · ${handsLabel}`;
  const now=performance.now();
  const recentInference=S.handInferenceTimes.filter(sample=>now-sample.at<=2000);
  const averageMs=recentInference.length?recentInference.reduce((sum,sample)=>sum+sample.ms,0)/recentInference.length:null;
  const inputSize=S.lastInferenceInputWidth&&S.lastInferenceInputHeight
    ?`${S.lastInferenceInputWidth} × ${S.lastInferenceInputHeight}`
    :`${handProfileForConfig(S.handInferenceConfig).maxWidth} × ${handProfileForConfig(S.handInferenceConfig).maxHeight} max`;
  const cursorRate=rollingRate(S.cursorPositionTimes,now,2000);
  const recentAges=S.handResultAgeSamples.filter(sample=>now-sample.at<=2000);
  const averageAge=recentAges.length?recentAges.reduce((sum,sample)=>sum+sample.ms,0)/recentAges.length:null;
  const resultAge=Number.isFinite(S.lastHandResultAgeMs)
    ?`${S.lastHandResultAgeMs.toFixed(0)} ms latest${averageAge===null?'':` / ${averageAge.toFixed(0)} ms avg`} (${S.lastHandResultAgeSource})`
    :'—';
  setText('#handInferenceActiveProfile',`${S.trackingOn?'Active':'Selected'} inference: ${inputSize} · ${delegate} · ${handsLabel}`);
  setText('#handInferenceLiveStats',`Inference: ${Number.isFinite(S.lastInferenceMs)?`${S.lastInferenceMs.toFixed(1)} ms latest${averageMs===null?'':` / ${averageMs.toFixed(1)} ms avg`}`:'—'} · Cursor writes: ${cursorRate} · Result age: ${resultAge}`);
  const benchmarkActive=Boolean(S.handBenchmark?.active);
  const gpuTrialActive=Boolean(S.handGpuTrial?.active);
  if($('#handBenchmarkAll'))$('#handBenchmarkAll').textContent=benchmarkActive?'Stop evaluation':'Optimize one-hand GPU';
  if($('#handBenchmarkAll'))$('#handBenchmarkAll').disabled=gpuTrialActive;
  if($('#handBenchmarkReset'))$('#handBenchmarkReset').disabled=benchmarkActive;
  if($('#handGpuBaselineRestore'))$('#handGpuBaselineRestore').disabled=benchmarkActive||gpuTrialActive||S.trackingBusy;
  if($('#handTrackingHands')) {
    $('#handTrackingHands').value=String(S.handInferenceConfig.numHands);
    $('#handTrackingHands').disabled=benchmarkActive||gpuTrialActive||S.trackingBusy;
  }
  if($('#handGpuTrialStart')) {
    $('#handGpuTrialStart').disabled=benchmarkActive||gpuTrialActive||S.trackingBusy;
    $('#handGpuTrialStart').textContent=gpuTrialActive?'GPU trial running':'Try 640 × 480 GPU';
  }
  setText('#handBenchmarkActiveProfile',`Active profile: ${config}`);
  refreshHandGpuTrialAvailabilityStatus();
}

function setHandBenchmarkStatus(message) {
  setText('#cursorBenchmarkStatus',message);
  setText('#handBenchmarkStatus',message);
}

function setHandGpuTrialStatus(message,state=null) {
  const status=$('#handGpuTrialStatus');
  if(!status)return;
  status.textContent=message;
  if(state)status.dataset.trialState=state;
}

function refreshHandGpuTrialAvailabilityStatus() {
  const status=$('#handGpuTrialStatus');
  if(!status||S.handGpuTrial?.active)return;
  const state=status.dataset.trialState||'idle';
  if(!['idle','ready','camera-required','camera-starting','tracking-busy','benchmark-required','mode-required'].includes(state))return;
  if(S.handBenchmark?.active) {
    setHandGpuTrialStatus('Stop the webcam benchmark before starting the GPU trial.','benchmark-required');
  } else if(S.cameraBusy) {
    setHandGpuTrialStatus('Camera is starting. Wait for it to finish before trying 640 × 480 GPU.','camera-starting');
  } else if(!S.cameraOn) {
    setHandGpuTrialStatus('Camera is off. Start the webcam before trying 640 × 480 GPU.','camera-required');
  } else if(S.trackingBusy) {
    setHandGpuTrialStatus('Camera is live; wait for hand-tracking startup to finish, then try 640 × 480 GPU.','tracking-busy');
  } else if(CURSOR_TEST_ACTIVE&&S.cursorTestMode!=='normal') {
    setHandGpuTrialStatus('Switch to Normal mode to try GPU tracking with gestures and cursor mapping.','mode-required');
  } else {
    setHandGpuTrialStatus('Camera is live. Click Try 640 × 480 GPU to start the session-only trial.','ready');
  }
}

function setHandBenchmarkResults(message) {
  setText('#cursorBenchmarkResults',message);
  setText('#handBenchmarkResults',message);
}

function updateModelControls() {
  const hasModel = Boolean(S.modelRoot);
  const hasSelection = hasModel && Boolean(S.selectedId && S.componentById.has(S.selectedId));
  const practiceLocked = hasModel && S.assemblyMode === 'practice';
  $('#uploadTopBtn').hidden = hasModel;
  $('#replaceModelBtn').hidden = !hasModel;
  $('#addNxDependenciesTopBtn').hidden = !hasModel;
  $('#resetBtn').disabled = !hasModel || practiceLocked;
  $('#explodeBtn').disabled = !hasModel || S.components.length < 2 || practiceLocked;
  $('#explodeBtn').textContent = S.exploded ? 'Collapse' : 'Explode';
  $('#sectionBtn').disabled = !hasModel || practiceLocked;
  $('#sectionBtn').textContent = S.section ? 'Solid View' : 'Section View';
  $('#assembleBtn').disabled = !hasModel || practiceLocked;
  $('#hideComponentBtn').disabled = !hasSelection || practiceLocked;
  $('#isolateComponentBtn').disabled = !hasSelection || practiceLocked;
  $('#restoreComponentBtn').disabled = !hasSelection || practiceLocked;
  $('#showAllComponentsBtn').disabled = !hasModel || practiceLocked;
  const screwJack = Boolean(hasModel && S.mechanismController);
  $('#screwJackControls').hidden = !screwJack;
  $('#screwJackControls').querySelectorAll('button,input').forEach(control => {
    control.disabled = !screwJack || S.exploded || practiceLocked;
  });
  if (screwJack) updateScrewJackTravelReadout();
  updateMechanismControls();
  updateAssemblyLearning();
}

function updateMechanismControls() {
  const controller = S.motionController;
  const panel = $('#mechanismControls');
  if (!panel) return;
  panel.hidden = !controller || S.exploded;
  if (!controller) return;
  const slider = $('#motionSlider');
  slider.min = String(controller.min); slider.max = String(controller.max); slider.step = String(controller.step);
  slider.value = String(controller.value);
  setText('#mechanismTitle', (S.assemblySpec?.motion?.label || controller.label || 'MECHANISM').toUpperCase());
  setText('#mechanismReadout', `${Number(controller.value.toFixed(2))} ${controller.unit}`);
  $('#motionBackBtn').disabled = S.assemblyMode === 'practice' || controller.value <= controller.min;
  $('#motionForwardBtn').disabled = S.assemblyMode === 'practice' || controller.value >= controller.max;
  $('#motionSlider').disabled = S.assemblyMode === 'practice';
}

function updateScrewJackTravelReadout() {
  const controller = S.mechanismController;
  if (!controller) return;
  const travel = Number(controller.travelMm.toFixed(1));
  $('#screwTravelSlider').value = String(travel);
  setText('#screwTravelReadout', `${travel.toFixed(1)} / ${controller.maxTravelMm} mm`);
  setText('#screwTurnReadout', `${(travel / controller.pitchMm).toFixed(2)} turns · ${controller.pitchMm} mm/rev`);
  $('#retractScrewBtn').disabled = S.exploded || travel <= 0;
  $('#advanceScrewBtn').disabled = S.exploded || travel >= controller.maxTravelMm;
}

function cursorFrameIsCurrent(frame,currentGeneration,lastSequence) {
  return Boolean(frame&&frame.generation===currentGeneration&&frame.sequence===lastSequence);
}

function runCursorMappingSelfTest() {
  if(cursorMappingSelfTestResult!==null)return cursorMappingSelfTestResult;
  const viewport={left:100,top:50,width:800,height:600};
  const canvas={left:112,top:70,width:760,height:560};
  const close=(actual,expected)=>Math.abs(actual-expected)<1e-6;
  const cases=[
    [mapHandLandmarkToViewport({x:.25,y:.4},viewport,canvas,true),{x:582,y:244,ndcX:.5,ndcY:.2}],
    [mapHandLandmarkToViewport({x:.75,y:.4},viewport,canvas,true),{x:202,y:244,ndcX:-.5,ndcY:.2}],
    [mapHandLandmarkToViewport({x:.25,y:.4},viewport,canvas,false),{x:202,y:244,ndcX:-.5,ndcY:.2}],
    [mapHandLandmarkToViewport({x:.5,y:0},viewport,canvas,true),{ndcX:0,ndcY:1}],
    [mapHandLandmarkToViewport({x:.5,y:1},viewport,canvas,true),{ndcX:0,ndcY:-1}],
    [mapHandLandmarkToViewport({x:.5,y:.5},viewport,canvas,true),{ndcX:0,ndcY:0}]
  ];
  const mappingPass=cases.every(([actual,expected])=>actual&&Object.entries(expected).every(([key,value])=>close(actual[key],value)));
  const rangeCases=[
    [mapHandLandmarkToViewport({x:.85,y:.15},viewport,canvas,true,{range:.7,sensitivity:1}),{ndcX:-1,ndcY:1}],
    [mapHandLandmarkToViewport({x:.15,y:.85},viewport,canvas,true,{range:.7,sensitivity:1}),{ndcX:1,ndcY:-1}],
    [mapHandLandmarkToViewport({x:.5,y:.5},viewport,canvas,true,{range:.7,sensitivity:1}),{ndcX:0,ndcY:0}]
  ];
  const rangePass=rangeCases.every(([actual,expected])=>actual&&Object.entries(expected).every(([key,value])=>close(actual[key],value)));
  const lowCenter=mapHandLandmarkToViewport({x:.5,y:.5},viewport,canvas,true,{responseExponent:1.6});
  const lowMove=mapHandLandmarkToViewport({x:.4,y:.4},viewport,canvas,true,{responseExponent:1.6});
  const normalMove=mapHandLandmarkToViewport({x:.4,y:.4},viewport,canvas,true,{responseExponent:1});
  const highMove=mapHandLandmarkToViewport({x:.4,y:.4},viewport,canvas,true,{responseExponent:.8});
  const lowEdge=mapHandLandmarkToViewport({x:0,y:0},viewport,canvas,true,{responseExponent:1.6});
  const lowOppositeEdge=mapHandLandmarkToViewport({x:1,y:1},viewport,canvas,true,{responseExponent:1.6});
  const pivot=mapHandLandmarkToViewport({x:.3,y:.4},viewport,canvas,true,{responseExponent:1.6,
    pivot:{input:{x:.7,y:.4},output:{x:.63,y:.55}}});
  const firstLow=mapHandLandmarkToViewport({x:.3,y:.4},viewport,canvas,true,{responseExponent:1.6});
  const firstLowAnchored=mapHandLandmarkToViewport({x:.3,y:.4},viewport,canvas,true,{responseExponent:1.6,
    pivot:{input:{x:firstLow.movementInputX,y:firstLow.movementInputY},output:{x:firstLow.normalizedX,y:firstLow.normalizedY}}});
  const lowNearAnchor=mapHandLandmarkToViewport({x:.31,y:.4},viewport,canvas,true,{responseExponent:1.6,
    pivot:{input:{x:.7,y:.4},output:{x:.63,y:.55}}});
  const normalNearAnchor=mapHandLandmarkToViewport({x:.31,y:.4},viewport,canvas,true,{responseExponent:1,
    pivot:{input:{x:.7,y:.4},output:{x:.63,y:.55}}});
  const sensitivityPass=lowCenter&&lowMove&&normalMove&&highMove&&lowEdge&&lowOppositeEdge&&pivot
    &&close(lowCenter.ndcX,0)&&close(lowCenter.ndcY,0)
    &&Math.abs(lowMove.ndcX)<Math.abs(normalMove.ndcX)*.85
    &&Math.abs(lowMove.ndcX)>Math.abs(normalMove.ndcX)*.3
    &&Math.abs(highMove.ndcX)>Math.abs(normalMove.ndcX)
    &&close(lowEdge.ndcX,1)&&close(lowEdge.ndcY,1)
    &&close(lowOppositeEdge.ndcX,-1)&&close(lowOppositeEdge.ndcY,-1)
    &&close(pivot.normalizedX,.63)&&close(pivot.normalizedY,.55)
    &&close(firstLow.normalizedX,firstLowAnchored.normalizedX)&&close(firstLow.normalizedY,firstLowAnchored.normalizedY)
    &&Math.abs(lowNearAnchor.normalizedX-.63)<Math.abs(normalNearAnchor.normalizedX-.63)*.7
    &&Math.abs(lowNearAnchor.normalizedX-.63)>Math.abs(normalNearAnchor.normalizedX-.63)*.3;
  const freshnessPass=cursorFrameIsCurrent({generation:7,sequence:12},7,12)
    && !cursorFrameIsCurrent({generation:7,sequence:11},7,12)
    && !cursorFrameIsCurrent({generation:6,sequence:12},7,12)
    && isNewerTrackingSequence(12,11)&&!isNewerTrackingSequence(11,12);
  cursorMappingSelfTestResult=mappingPass&&rangePass&&sensitivityPass&&freshnessPass
    ?'PASS (mapping + sensitivity + range + frame order)':'FAIL (mapping, sensitivity, range, or frame order)';
  return cursorMappingSelfTestResult;
}

function formatCursorDiagnosticSummary() {
  if(!cursorDiagnosticsActive())return '';
  if(!cursorTimingSamples.length)return `Cursor diag: ${runCursorMappingSelfTest()} | collecting samples`;
  const fields=[
    ['frameGapMs','frame gap'],['frameToResultMs','frame→result'],['videoAgeMs','video age'],['bitmapMs','bitmap'],['inferenceMs','inference'],
    ['workerDeliveryMs','worker→main'],['landmarkMs','landmarks'],['previewCursorMs','preview DOM'],
    ['mappingMs','map'],['domMs','viewport DOM'],['viewportCursorMs','viewport total'],['resultHandlerMs','handler'],
    ['resultToRafMs','result→rAF'],['frameToRafMs','frame→rAF'],['renderToFinishMs','render→finish'],['resultToFinishMs','result→finish'],['raycastMs','raycast'],
    ['skeletonMs','skeleton'],['gestureMs','gesture'],['diagnosticsMs','debug DOM']
  ];
  const values=fields.map(([key,label])=>{
    const samples=cursorTimingSamples.map(sample=>sample[key]).filter(Number.isFinite);
    if(!samples.length)return `${label}=--`;
    const average=samples.reduce((sum,value)=>sum+value,0)/samples.length;
    return `${label}=${average.toFixed(1)}/${Math.max(...samples).toFixed(1)}`;
  });
  const renderValues=['renderMs','frameIntervalMs'].map((key,index)=>{
    const samples=renderTimingSamples.map(sample=>sample[key]).filter(Number.isFinite);
    if(!samples.length)return `${index?'Three.js frame interval':'Three.js CPU submit'}=--`;
    const average=samples.reduce((sum,value)=>sum+value,0)/samples.length;
    return `${index?'Three.js frame interval':'Three.js CPU submit'}=${average.toFixed(1)}/${Math.max(...samples).toFixed(1)}`;
  });
  return `Cursor #${cursorTimingSamples[cursorTimingSamples.length-1].sequence}; avg/max ms (last ${cursorTimingSamples.length}): ${values.slice(0,8).join(' | ')}\n${values.slice(8).join(' | ')}\n${renderValues.join(' | ')} | ${runCursorMappingSelfTest()}\nFrame→result starts at JS frame observation; result→rAF is pre-paint. GPU completion and camera-to-photon latency are not measured.`;
}

function recordCursorTimingSample(sample) {
  if(!cursorDiagnosticsActive())return;
  cursorTimingSamples.push({...sample,mode:S.cursorTestMode,diagnosticsMs:lastCursorDiagnosticsMs});
  if(cursorTimingSamples.length>CURSOR_DIAGNOSTIC_SAMPLE_LIMIT)cursorTimingSamples.shift();
  if(!CURSOR_TEST_ACTIVE||S.cursorTestMode==='normal')scheduleInteractionDebugUpdate();
}

function timingAverageAndMax(key) {
  const values=cursorTimingSamples.filter(sample=>!CURSOR_TEST_ACTIVE||sample.mode===S.cursorTestMode)
    .map(sample=>sample[key]).filter(Number.isFinite);
  return values.length?{average:values.reduce((sum,value)=>sum+value,0)/values.length,max:Math.max(...values)}:null;
}

function formatTimingAverageAndMax(key,suffix=' ms') {
  const summary=timingAverageAndMax(key);
  return summary?`${summary.average.toFixed(1)}${suffix} avg / ${summary.max.toFixed(1)} max`:'collecting';
}

function recordDisplayedResultAge(timing,capture,displayedAt=performance.now()) {
  if(!timing)return;
  const captureTimestamp=Number.isFinite(capture?.captureTime)?capture.captureTime:null;
  const frameObservedAt=Number.isFinite(capture?.frameObservedAt)?capture.frameObservedAt:null;
  timing.displayAgeMs=captureTimestamp!==null?Math.max(0,displayedAt-captureTimestamp)
    :frameObservedAt!==null?Math.max(0,displayedAt-frameObservedAt):null;
  timing.displayAgeSource=captureTimestamp!==null?'camera capture timestamp'
    :frameObservedAt!==null?'JS video-frame observation':'unavailable';
}

function recordLiveHandResultAge(capture,receivedAt=performance.now()) {
  const captureTime=Number.isFinite(capture?.captureTime)?capture.captureTime:null;
  const observedAt=Number.isFinite(capture?.frameObservedAt)?capture.frameObservedAt:null;
  const ageMs=captureTime!==null?Math.max(0,receivedAt-captureTime)
    :observedAt!==null?Math.max(0,receivedAt-observedAt):null;
  if(!Number.isFinite(ageMs))return;
  const source=captureTime!==null?'camera capture':'JS frame observation';
  S.lastHandResultAgeMs=ageMs; S.lastHandResultAgeSource=source;
  S.handResultAgeSamples.push({at:receivedAt,ms:ageMs});
  while(S.handResultAgeSamples.length&&receivedAt-S.handResultAgeSamples[0].at>10000)S.handResultAgeSamples.shift();
}

function rollingRate(times,now=performance.now(),windowMs=2000) {
  while(times.length&&now-times[0]>windowMs)times.shift();
  if(times.length<2)return times.length?`${times.length} frame`:'0';
  const elapsed=times[times.length-1]-times[0];
  return elapsed>0?`${((times.length-1)*1000/elapsed).toFixed(1)} fps`:'0';
}

function updateCursorTestPanel() {
  if(!CURSOR_TEST_ACTIVE||!S.cursorTestMode)return;
  updateHandInferenceReadout();
  const mode=S.cursorTestMode;
  const cameraActive=S.cameraOn&&S.trackingOn;
  const source=S.cursorTestSource==='simulated'?' · SIMULATED LANDMARKS':S.cursorTestSource==='live'?' · LIVE MEDIAPIPE':'';
  const status=mode==='mouse'?'Mouse test · move over the 3D viewer; no camera or raycast is used.'
    :mode==='raw'?`Raw hand test · ${cameraActive?'webcam and MediaPipe active':S.cameraBusy||S.trackingBusy?'starting webcam / MediaPipe':'webcam / MediaPipe inactive'}${source}.`
      :`Normal pipeline · gesture processing, raycasting, preview skeleton and diagnostics are enabled${source}.`;
  setText('#cursorTestStatus',status);
  const range=$('#cursorTestRange'),sensitivity=$('#cursorTestSensitivity');
  if(range&&document.activeElement!==range)range.value=String(Math.round(S.cursorTestRange*100));
  if(sensitivity&&document.activeElement!==sensitivity)sensitivity.value=String(Math.round(S.cursorTestSensitivity*100));
  setText('#cursorTestRangeValue',`${Math.round(S.cursorTestRange*100)}%`);
  setText('#cursorTestSensitivityValue',`${Math.round(S.cursorTestSensitivity*100)}%`);
  const rangeControls=$('#cursorTestRangeControls');
  if(rangeControls)rangeControls.hidden=mode!=='raw';
  const resolutionSelect=$('#cursorBenchmarkResolution'),delegateSelect=$('#cursorBenchmarkDelegate');
  if(resolutionSelect&&document.activeElement!==resolutionSelect)resolutionSelect.value=S.handInferenceConfig.profileId;
  if(delegateSelect&&document.activeElement!==delegateSelect)delegateSelect.value=S.handInferenceConfig.delegate;
  setText('#cursorBenchmarkActiveProfile',`Active profile: ${handConfigLabel(S.handInferenceConfig)}`);
  const benchmarkActive=Boolean(S.handBenchmark?.active);
  const compareButton=$('#cursorBenchmarkAll');
  if(compareButton)compareButton.textContent=benchmarkActive?'Stop benchmark':'Compare all';
  if($('#cursorBenchmarkSelected'))$('#cursorBenchmarkSelected').disabled=benchmarkActive;
  if(resolutionSelect)resolutionSelect.disabled=benchmarkActive;
  if(delegateSelect)delegateSelect.disabled=benchmarkActive;
  if($('#cursorBenchmarkReset'))$('#cursorBenchmarkReset').disabled=benchmarkActive;
  for(const button of $$('[data-cursor-test-mode]'))button.setAttribute('aria-pressed',String(button.dataset.cursorTestMode===mode));
  const cameraRate=mode==='mouse'?'— (camera off)':S.videoFrameTimes.length?`${rollingRate(S.videoFrameTimes)} · video callbacks`:'waiting for video frames';
  setText('#cursorTestCameraRate',cameraRate);
  setText('#cursorTestInferenceRate',mode==='mouse'?'— (camera off)':`${S.handInferenceHz||0} results / rolling second`);
  setText('#cursorTestInferenceTime',mode==='mouse'?'— (not measured)':formatTimingAverageAndMax('inferenceMs'));
  const workerDelay=timingAverageAndMax('workerDeliveryMs');
  setText('#cursorTestWorkerDelay',mode==='mouse'?'— (not measured)':workerDelay?`${workerDelay.average.toFixed(1)} ms avg / ${workerDelay.max.toFixed(1)} max`:'collecting');
  const resultAge=timingAverageAndMax('displayAgeMs');
  const ageSample=[...cursorTimingSamples].reverse().find(sample=>(!CURSOR_TEST_ACTIVE||sample.mode===mode)&&Number.isFinite(sample.displayAgeMs));
  setText('#cursorTestResultAge',mode==='mouse'?'not measured':resultAge
    ?(resultAge.average.toFixed(1)+' ms avg / '+resultAge.max.toFixed(1)+' max; '+(ageSample?.displayAgeSource||'browser timestamp')):'collecting');
  const positions=S.cursorPositionTimes,now=performance.now();
  while(positions.length&&now-positions[0]>2000)positions.shift();
  const cursorRate=rollingRate(positions,now,2000);
  const intervals=[];
  for(let index=1;index<positions.length;index++)intervals.push(positions[index]-positions[index-1]);
  const intervalText=intervals.length?`${(intervals.reduce((sum,value)=>sum+value,0)/intervals.length).toFixed(1)} ms avg`:'—';
  setText('#cursorTestCursorRate',`${cursorRate} / ${intervalText}`);
  setText('#cursorTestRaycast',mode==='normal'?formatTimingAverageAndMax('raycastMs'):'— (bypassed in this mode)');
  const recentLongTasks=S.cursorTestLongTasks.filter(item=>now-item.at<=10000);
  const longest=recentLongTasks.length?Math.max(...recentLongTasks.map(item=>item.duration)):0;
  setText('#cursorTestLongTasks',S.cursorTestObserver?`${recentLongTasks.length} >50 ms / 10 s · max ${longest.toFixed(0)} ms`:'unavailable in this browser');
}

function startCursorTestLongTaskObserver() {
  if(!CURSOR_TEST_ACTIVE||!('PerformanceObserver'in window)||S.cursorTestObserver)return;
  try {
    const observer=new PerformanceObserver(list=>{
      for(const entry of list.getEntries())S.cursorTestLongTasks.push({at:performance.now(),duration:entry.duration});
      const cutoff=performance.now()-10000;
      while(S.cursorTestLongTasks.length&&S.cursorTestLongTasks[0].at<cutoff)S.cursorTestLongTasks.shift();
    });
    observer.observe({type:'longtask',buffered:true}); S.cursorTestObserver=observer;
  } catch { S.cursorTestObserver=null; }
}

function startCursorVideoFrameTelemetry(video) {
  if(!video?.requestVideoFrameCallback)return;
  const onVideoFrame=(now,metadata={})=>{
    if(!S.cameraOn||S.stream===null)return;
    if(CURSOR_TEST_ACTIVE) {
      S.videoFrameTimes.push(now);
      while(S.videoFrameTimes.length&&now-S.videoFrameTimes[0]>2000)S.videoFrameTimes.shift();
    }
    S.lastVideoFrameMetadata={mediaTime:metadata.mediaTime,
      captureTime:Number.isFinite(metadata.captureTime)?metadata.captureTime:null,
      receiveTime:metadata.receiveTime,presentedFrames:metadata.presentedFrames,observedAt:now};
    S.videoFrameCallbackId=video.requestVideoFrameCallback(onVideoFrame);
  };
  S.videoFrameTimes.length=0; S.lastVideoFrameMetadata=null;
  S.videoFrameCallbackId=video.requestVideoFrameCallback(onVideoFrame);
}

function stopCursorVideoFrameTelemetry(video) {
  if(S.videoFrameCallbackId!==null&&video?.cancelVideoFrameCallback)video.cancelVideoFrameCallback(S.videoFrameCallbackId);
  S.videoFrameCallbackId=null; S.lastVideoFrameMetadata=null; S.videoFrameTimes.length=0;
}

function updateInteractionDebug() {
  const diagnosticsStarted=cursorDiagnosticsActive()?performance.now():0;
  updateGestureMovementIndicator(engine?.lastUpdate || null);
  const record=S.selectedId ? S.componentById.get(S.selectedId) : null;
  const hit=S.lastRaycastHit===null?'WAITING':S.lastRaycastHit?'YES':'NO';
  const update=engine?.lastUpdate || {};
  const detected=update.detectedGesture && update.detectedGesture!=='NO GESTURE' ? update.detectedGesture : 'NONE';
  const confidence=Number.isFinite(update.confidence) ? `${Math.round(update.confidence*100)}%` : '--';
  const pinchDistance=Number.isFinite(update.pinchDistanceRatio) ? `${update.pinchDistanceRatio.toFixed(2)} palm widths` : '--';
  const pinchThreshold=Number.isFinite(update.pinchActivationThreshold) && Number.isFinite(update.pinchReleaseThreshold)
    ? `${update.pinchActivationThreshold.toFixed(2)} / ${update.pinchReleaseThreshold.toFixed(2)} palm widths` : '--';
  const pinchState=update.pinchState || (engine?.pinchActive?'ACTIVE':'NO HAND');
  const dragging=S.handMove ? `ACTIVE (${S.handMove.recordId})` : 'IDLE';
  const action=S.lastGestureAction || {name:'NONE',status:'NOT RUN',detail:'No gesture action has run yet'};
  const detail=String(action.detail || '').replace(/[\r\n]+/g,' ').slice(0,110);
  const targetId=S.lastRaycastComponentId;
  const target=targetId ? S.componentById.get(targetId) : null;
  const thumb=update.pinchThumb ? `${update.pinchThumb.x.toFixed(3)},${update.pinchThumb.y.toFixed(3)}` : '--';
  const index=update.pinchIndex ? `${update.pinchIndex.x.toFixed(3)},${update.pinchIndex.y.toFixed(3)}` : '--';
  const screen=S.lastHandViewport;
  const screenText=screen ? `${screen.frameWidth}x${screen.frameHeight} frame -> ${Math.round(screen.clientX)},${Math.round(screen.clientY)} px (${Math.round(screen.x)},${Math.round(screen.y)} / ${Math.round(screen.viewportWidth)}x${Math.round(screen.viewportHeight)})` : '--';
  const targetText=target ? `${target.name} [${target.id}]` : S.lastRaycastHit===null?'WAITING':'NO COMPONENT';
  setText('#gestureDebug', `Gesture: ${detected} | Confidence: ${confidence}\nThumb tip: ${thumb} | Index tip: ${index} (normalized video x/y)\nPinch: ${pinchState} | Distance: ${pinchDistance} | Activate/release: ${pinchThreshold}\nCursor: ${screenText} | Raycast: ${hit} | Target: ${targetText}\nSelected: ${record?.name || 'NONE'} [${record?.id || 'â€”'}] | Drag: ${dragging}\nLast action: ${action.name} | ${action.status}${detail ? ` | ${detail}` : ''}`);
  setText('#pinchSelectionTrace',formatPinchSelectionTrace(S.selectionTrace));
  const timing=`MediaPipe ${Number.isFinite(S.lastInferenceMs)?`${S.lastInferenceMs.toFixed(1)} ms`:'--'} | ${S.handInferenceHz||0} Hz | gesture ${Number.isFinite(S.lastGestureProcessMs)?`${S.lastGestureProcessMs.toFixed(2)} ms`:'--'} | round trip ${Number.isFinite(S.lastInferenceRoundTripMs)?`${S.lastInferenceRoundTripMs.toFixed(1)} ms`:'--'}`;
  $('#gestureDebug').textContent += `\n${timing}${cursorDiagnosticsActive()?`\n${formatCursorDiagnosticSummary()}`:''}`;
  if(cursorDiagnosticsActive())lastCursorDiagnosticsMs=performance.now()-diagnosticsStarted;
}

let interactionDebugTimer = null;
let lastViewportReadoutAt=-Infinity;
let pinchTraceOriginAt=null;
let pinchTraceMoveSignalLogged=false;

function tracePinchInteraction(name,details={}) {
  if(!DEBUG_LOGGING_ENABLED)return;
  const now=performance.now();
  const elapsed=Number.isFinite(pinchTraceOriginAt)?Math.max(0,now-pinchTraceOriginAt):0;
  console.info(`[BREAK2LEARN pinch t=${now.toFixed(1)}ms +${elapsed.toFixed(1)}ms] ${name}`,details);
}

function traceGestureInteraction(event) {
  if(!DEBUG_LOGGING_ENABLED||!event?.name)return;
  if(event.name==='PINCH_ACTIVE') { pinchTraceOriginAt=Number.isFinite(event.time)?event.time:performance.now(); pinchTraceMoveSignalLogged=false; }
  if(event.name==='PINCH_MOVE_SIGNAL') {
    if(pinchTraceMoveSignalLogged)return;
    pinchTraceMoveSignalLogged=true;
  }
  tracePinchInteraction(event.name,{...(event.details||{}),engineTimeMs:event.time});
}

function traceFirstComponentMovement(record,beforePosition,blockedBy=null) {
  const drag=S.handMove;
  if(!drag||drag.firstMovementLogged||!beforePosition||!record?.object?.position)return;
  const distance=beforePosition.distanceTo(record.object.position);
  if(!(distance>1e-8))return;
  drag.firstMovementLogged=true;
  tracePinchInteraction('FIRST_COMPONENT_MOVEMENT',{recordId:record.id,delta3d:distance,blockedBy});
}

function scheduleInteractionDebugUpdate() {
  if (interactionDebugTimer !== null) return;
  interactionDebugTimer = setTimeout(() => {
    interactionDebugTimer = null;
    updateInteractionDebug();
  }, 80);
}

function registeredOccurrenceMeshSummary() {
  return S.components.map(record=>{
    const meshes=[];
    record.object?.traverse?.(node=>{
      if(node.isMesh) meshes.push({meshId:node.uuid,name:node.name||node.type,visible:isObjectEffectivelyVisible(node)});
    });
    return {occurrenceId:record.id,occurrenceObjectId:record.object?.uuid||null,objectName:record.object?.name||'',meshCount:meshes.length,meshes};
  });
}

function beginPinchSelectionTrace(position) {
  const step=S.trainingSteps[S.assemblyStepIndex]||null;
  const eligible=step?step.componentIds.filter(id=>isTrainingComponentAllowed(id)):[];
  S.selectionTrace={
    interaction:++S.selectionTraceSequence,startedAt:performance.now(),assemblyId:S.assemblyId||S.modelName||'none',
    mode:S.assemblyMode,stepIndex:step?S.assemblyStepIndex+1:0,stepTitle:step?.title||'none',
    requiredOccurrenceIds:[...(step?.componentIds||[])],completedOccurrenceIds:[...S.practicePlaced],
    newlyUnlockedOccurrenceIds:eligible,registeredOccurrenceMeshes:registeredOccurrenceMeshSummary(),
    initialFingertip:position&&Number.isFinite(position.x)&&Number.isFinite(position.y)?{videoX:position.x,videoY:position.y}:null,
    viewportPoint:S.lastHandViewport?{clientX:S.lastHandViewport.clientX,clientY:S.lastHandViewport.clientY,x:S.lastHandViewport.x,y:S.lastHandViewport.y,ndcX:S.lastHandViewport.ndcX,ndcY:S.lastHandViewport.ndcY}:null,
    dispatchReceived:true,handlerEntered:false,stage:'PINCH_EVENT_RECEIVED',reason:'Waiting for selection handler',raycastHits:[]
  };
  return S.selectionTrace;
}

function formatPinchSelectionTrace(trace) {
  const live=engine?.lastUpdate||{};
  const liveText=`Live gesture: ${live.detectedGesture||'none'} | stable: ${live.stable===true?'yes':live.stable===false?'no':'--'} | action applied: ${live.actionApplied===true?'yes':live.actionApplied===false?'no':'--'}`;
  if(!trace) return `No PINCH event has reached selectAt yet. ${liveText}`;
  const required=trace.requiredOccurrenceIds.join(', ')||'none';
  const completed=trace.completedOccurrenceIds.join(', ')||'none';
  const unlocked=trace.newlyUnlockedOccurrenceIds.join(', ')||'none';
  const registered=trace.registeredOccurrenceMeshes.map(item=>`${item.occurrenceId}[${item.meshCount}:${item.meshes.map(mesh=>mesh.meshId).join('/')||'no-mesh'}]`).join(', ')||'none';
  const point=trace.pointer||trace.viewportPoint||{};
  const video=trace.pointer||trace.initialFingertip||{};
  const pointText=`video ${video.videoX?.toFixed?.(4)??'--'},${video.videoY?.toFixed?.(4)??'--'} | screen ${point.clientX?.toFixed?.(0)??'--'},${point.clientY?.toFixed?.(0)??'--'} px | NDC ${point.ndcX?.toFixed?.(4)??'--'},${point.ndcY?.toFixed?.(4)??'--'}`;
  const hitText=trace.raycastHits.map(hit=>`${hit.meshName||hit.meshType}#${hit.meshId} marker=${hit.markerIds.join('/')||'none'} -> ${hit.resolvedOccurrenceId||'unresolved'} (${hit.reason})`).join(' || ')||'none';
  return `PINCH #${trace.interaction}: ${trace.stage} | ${trace.reason}\n${liveText}\nAssembly ${trace.assemblyId} | ${trace.mode} | Step ${trace.stepIndex}: ${trace.stepTitle}\nRequired: ${required}\nCompleted: ${completed}\nNewly unlocked/eligible: ${unlocked}\nRegistered mesh IDs: ${registered}\nFingertip: ${pointText}\nDispatcher: ${trace.dispatchReceived?'received':'not received'} | selectAt: ${trace.handlerEntered?'entered':'not entered'} | selected: ${trace.selectedOccurrenceId||'none'}\nRay hits: ${hitText}`;
}

function updateGestureMovementIndicator(update=null) {
  const dragging=Boolean(S.handMove);
  const gesture=update?.detectedGesture || '';
  const state=dragging?'moving':update?.stable?'active':gesture && gesture!=='NO GESTURE'?'detecting':'idle';
  for (const indicator of [$('#gestureMovementIndicator'),$('#learningGestureMovementIndicator')].filter(Boolean)) indicator.dataset.state=state;
  setText('#learningDetectedGesture',gesture && gesture!=='NO GESTURE'?gesture:'NONE');
  setText('#learningDragStatus',dragging?'MOVING':update?.stable?'READY':'WAITING');
}

function syncModelOverlay() {
  const hasModel = Boolean(S.modelRoot);
  $('#emptyState').hidden = hasModel;
  $('#viewportHint').hidden = !hasModel;
}

function renderDashboardSection() {
  const mode = $('.nav-item.active')?.dataset.mode || 'Explore';
  const config = DASHBOARD_SECTIONS[mode] || DASHBOARD_SECTIONS.Explore;
  const learning = mode === 'Learn';
  const studio = mode === 'Gestures';
  $('#gestureLearning').hidden = !learning;
  $('#gestureStudio').hidden = !studio;
  $('#uploadTopBtn').hidden = studio;
  $('.dashboard-main').classList.toggle('learning-mode', learning);
  $('.dashboard-main').classList.toggle('studio-mode', studio);
  showSharedHandPreview(learning ? 'learn' : studio ? 'studio' : 'home');
  setText('#workspaceTitle', config.title);
  setText('#workspaceMessage', mode === 'Explore'
    ? (S.modelRoot ? 'Understand an assembly by interacting with its parts.' : 'Upload a model created in Siemens NX or another supported CAD tool.')
    : config.message);
  const panel = $('#sectionPanel');
  panel.hidden = !config.panelTitle;
  if (config.panelTitle) {
    setText('#sectionPanelTitle', config.panelTitle);
    setText('#sectionPanelMessage', config.panelMessage);
  }
  const action = $('#sectionActionButton');
  action.hidden = !config.action;
  action.textContent = config.action || '';
  action.dataset.action = config.actionType || '';
  updateMetrics();
}

function setDashboardSection(mode) {
  if (!DASHBOARD_SECTIONS[mode]) return;
  if (mode !== 'Gestures' && learningSession) exitGestureLearning();
  if (mode === 'Learn' && S.assemblyMode === 'practice' && ASSEMBLY_TRAINING[S.assemblyId]) setAssemblyLearnMode();
  $$('.nav-item').forEach(button => {
    const active = button.dataset.mode === mode;
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  renderDashboardSection();
}

function openModelPicker() {
  const input = $('#modelFile');
  if (input.disabled) {
    const message = 'A model import is already in progress. Wait for it to finish before selecting another file.';
    setText('#workspaceMessage', message); showError(message); return;
  }
  clearError();
  input.click();
}

function handleSectionAction() {
  switch ($('#sectionActionButton').dataset.action) {
    case 'choose-model': openModelPicker(); break;
    case 'explore': setDashboardSection('Explore'); break;
    case 'toggle-tracking': toggleHandTracking(); break;
    case 'settings':
      $('#gestureSettings').open = true;
      $('#gestureSettings').scrollIntoView({behavior: 'smooth', block: 'center'});
      break;
  }
}
function updateCameraControls() {
  const cameraButton = $('#cameraBtn');
  const trackingButton = $('#trackingBtn');
  const restartButton = $('#restartCameraBtn');
  setText('#cameraStatus', S.cameraBusy ? 'Requesting Camera…' : S.cameraOn ? 'Disable Camera' : 'Enable Camera');
  setText('#cameraReadout', S.cameraBusy ? 'STARTING' : S.cameraOn ? 'ON' : 'OFF');
  setText('#trackingStatus', S.trackingBusy ? 'LOADING' : S.trackingOn ? 'ON' : 'OFF');
  setText('#studioCamera',S.cameraBusy?'STARTING':S.cameraOn?'ON':'OFF');
  setText('#studioTracking',S.trackingBusy?'LOADING':S.trackingOn?'ON':'OFF');
  cameraButton.disabled = S.cameraBusy;
  cameraButton.title = S.cameraStatus;
  cameraButton.setAttribute('aria-pressed', String(S.cameraOn));
  $('#cameraDot').className = `dot ${S.cameraDot}`;
  trackingButton.textContent = S.trackingBusy ? 'Cancel Hand Tracking' : S.trackingOn ? 'Stop Hand Tracking' : S.trackingError ? 'Retry Hand Tracking' : 'Enable Hand Tracking';
  trackingButton.disabled = S.cameraBusy;
  trackingButton.setAttribute('aria-pressed', String(S.trackingOn || S.trackingBusy));
  restartButton.disabled = !S.cameraOn || S.cameraBusy;
  refreshHandGpuTrialAvailabilityStatus();
}

function setCameraLabel(status, dot = 'off') {
  S.cameraStatus = status; S.cameraDot = dot; updateCameraControls();
}

function init3D() {
  const viewport = $('#viewport');
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0a111a);
  camera = new THREE.PerspectiveCamera(42, viewport.clientWidth / viewport.clientHeight, .01, 10000);
  camera.position.set(5, 4, 7);
  renderer = new THREE.WebGLRenderer({antialias: true, alpha: false});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(viewport.clientWidth, viewport.clientHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.localClippingEnabled = true;
  viewport.prepend(renderer.domElement);
  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = .075;
  controls.minDistance = .05;
  controls.maxDistance = 10000;
  scene.add(new THREE.HemisphereLight(0xc9ddff, 0x1b2533, 2));
  const key = new THREE.DirectionalLight(0xffffff, 3.1); key.position.set(4, 8, 6); scene.add(key);
  const fill = new THREE.DirectionalLight(0x7ca8ff, 1.2); fill.position.set(-5, 3, -4); scene.add(fill);
  const grid = new THREE.GridHelper(30, 60, 0x29425f, 0x192a3d); grid.position.y = GROUND_PLANE_Y;
  grid.material.transparent = true; grid.material.opacity = .6; scene.add(grid);
  S.gridHelper = grid;
  raycaster = new THREE.Raycaster(); pointer = new THREE.Vector2();
  renderer.domElement.addEventListener('pointerdown', pickAtPointer);
  window.addEventListener('resize', resize);
  document.addEventListener('visibilitychange', handleRenderVisibilityChange);
  animate();
}

function resize() {
  if (!renderer) return;
  const viewport = $('#viewport');
  camera.aspect = viewport.clientWidth / Math.max(viewport.clientHeight, 1);
  camera.updateProjectionMatrix(); renderer.setSize(viewport.clientWidth, viewport.clientHeight);
  if (S.cameraOn) {
    drawHandSkeleton(S.lastLandmarks || []);
    updateHandCursor(S.primaryHand?.[8] || null);
    updateViewportHandCursor(S.primaryHand?.[8] || null);
  }
}

function disposeObject(object) {
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  const collectTexture = value => {
    if (value?.isTexture) textures.add(value);
    else if (Array.isArray(value)) for (const item of value) collectTexture(item);
  };
  object.traverse(node => {
    if (node.geometry) geometries.add(node.geometry);
    if (!node.material) return;
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
      if (materials.has(material)) continue;
      materials.add(material);
      for (const value of Object.values(material)) collectTexture(value);
      for (const uniform of Object.values(material.uniforms || {})) collectTexture(uniform?.value);
    }
  });
  for (const geometry of geometries) geometry.dispose();
  for (const material of materials) material.dispose();
  for (const texture of textures) texture.dispose();
}

function clearModel() {
  stopMechanismRun();
  clearError();
  if (S.selectionHelper) { scene.remove(S.selectionHelper); S.selectionHelper.geometry.dispose(); S.selectionHelper.material.dispose(); }
  if (S.modelRoot) { scene.remove(S.modelRoot); disposeObject(S.modelRoot); }
  S.modelRoot = null; S.components = []; S.componentById.clear(); S.selectedId = null;
  S.mechanismController = null; S.motionController = null; S.hierarchyNodes = []; S.modelUpAxis = 'Y';
  S.assemblyId = null; S.assemblySpec = null; S.assemblyMode = 'learn'; S.assemblyStepIndex = 0; S.trainingDirection = 'assemble'; S.trainingSteps = []; S.practicePlaced.clear(); S.interactionById.clear();
  S.screwJackDiagnostics = null; S.screwJackAssemblyData = null; S.screwJackExplodedData = null;
  if (S.gridHelper) { S.gridHelper.rotation.set(0,0,0); S.gridHelper.position.set(0,GROUND_PLANE_Y,0); }
  if (camera) camera.up.set(0,1,0);
  if (controls) controls.object.up.set(0,1,0);
  S.selectionHelper = null; S.separated.clear(); S.exploded = false; S.section = false; S.selectionTrace=null;
  S.sectionPlane = null; S.handMove = null; S.cameraSnapshot = null; S.explodeCameraState=null; S.practiceCameraState=null; S.modelBasePosition = null; S.modelBaseQuaternion = null; S.modelBaseScale = null; S.originalBounds = null; S.lastRaycastHit = null; S.lastRaycastComponentId=null; S.lastHandViewport=null;
  if (controls) controls.enabled = true;
  setText('#dragStatus', 'IDLE');
  S.currentRecordId = null; S.currentBackendModelId = null; S.modelFormat = '';
  setText('#modelName', 'No model loaded'); setText('#modelStatus', 'NO MODEL');
  setText('#modelDetails', 'No uploaded model');
  setText('#workspaceMessage', 'Upload a model created in Siemens NX or another supported CAD tool.');
  setText('#assemblyOption', 'No model loaded'); $('#assemblyOption').value = 'current'; $('#assemblySelect').disabled = false;
  setText('#selectedName', 'Nothing selected');
  setText('#selectedDescription', 'Select a component to inspect it.');
  $('#selectedTags').replaceChildren(); $('#assemblyTree').innerHTML = '<div class="tree-empty">No assembly loaded. Upload a Siemens NX model or another supported model to begin.</div>';
  syncModelOverlay();
  updateModelControls();
  setText('#partCount', '0'); setAction('Upload a model to begin'); renderDashboardSection(); updateInteractionDebug();
}

function cloneMaterials(root) {
  root.traverse(node => {
    if (node.isMesh && node.material) node.material = Array.isArray(node.material) ? node.material.map(m => m.clone()) : node.material.clone();
  });
}

function fitModel() {
  camera.up.set(0,1,0); controls.object.up.set(0,1,0);
  const bounds = new THREE.Box3().setFromObject(S.modelRoot);
  if (bounds.isEmpty()) throw new Error('The uploaded file contains no visible geometry.');
  const size = bounds.getSize(new THREE.Vector3());
  const extent = Math.max(size.x, size.y, size.z);
  if (!Number.isFinite(extent) || extent <= 0) throw new Error('The uploaded model has zero-size geometry.');
  S.modelRoot.scale.multiplyScalar(4 / extent);
  S.modelRoot.updateMatrixWorld(true);
  const scaledBounds = new THREE.Box3().setFromObject(S.modelRoot);
  S.modelRoot.position.sub(scaledBounds.getCenter(new THREE.Vector3()));
  S.modelRoot.updateMatrixWorld(true);
  const centeredBounds = new THREE.Box3().setFromObject(S.modelRoot);
  S.modelRoot.position.y += GROUND_PLANE_Y - centeredBounds.min.y;
  S.modelRoot.updateMatrixWorld(true);

  const normalized = new THREE.Box3().setFromObject(S.modelRoot);
  S.originalBounds = normalized.clone();
  const target = normalized.getCenter(new THREE.Vector3());
  const radius = Math.max(normalized.getBoundingSphere(new THREE.Sphere()).radius, .1);
  const cameraDirection = new THREE.Vector3(2.2, 1.6, 2.6).normalize();
  camera.position.copy(target).add(cameraDirection);
  camera.lookAt(target); camera.updateMatrixWorld(true);
  const cameraRight = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0).normalize();
  const cameraUp = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1).normalize();
  const halfSize = {width: 0, height: 0, depth: 0};
  for (let cornerIndex = 0; cornerIndex < 8; cornerIndex++) {
    const corner = new THREE.Vector3(
      cornerIndex & 1 ? normalized.max.x : normalized.min.x,
      cornerIndex & 2 ? normalized.max.y : normalized.min.y,
      cornerIndex & 4 ? normalized.max.z : normalized.min.z
    ).sub(target);
    halfSize.width = Math.max(halfSize.width, Math.abs(corner.dot(cameraRight)));
    halfSize.height = Math.max(halfSize.height, Math.abs(corner.dot(cameraUp)));
    halfSize.depth = Math.max(halfSize.depth, Math.abs(corner.dot(cameraDirection)));
  }
  const verticalHalfFov = THREE.MathUtils.degToRad(camera.fov / 2);
  const horizontalHalfFov = Math.atan(Math.tan(verticalHalfFov) * camera.aspect);
  const fitDistance = Math.max(
    halfSize.height / Math.tan(verticalHalfFov),
    halfSize.width / Math.tan(horizontalHalfFov)
  ) + halfSize.depth;
  const distance = Math.max(fitDistance * 1.12, radius * 1.15, .1);
  controls.target.copy(target);
  camera.near = Math.max((distance - halfSize.depth) / 1000, .001);
  camera.far = Math.max(distance + halfSize.depth + radius * 4, 100);
  camera.position.copy(target).addScaledVector(cameraDirection, distance);
  camera.lookAt(target); controls.minDistance = radius * .12; controls.maxDistance = radius * 25;
  camera.updateProjectionMatrix(); controls.update();
  S.cameraSnapshot = {position: camera.position.clone(), target: controls.target.clone(), near: camera.near, far: camera.far, minDistance: controls.minDistance, maxDistance: controls.maxDistance};
}

function fitZUpModel() {
  const bounds = new THREE.Box3().setFromObject(S.modelRoot);
  if (bounds.isEmpty()) throw new Error('The generated assembly contains no visible geometry.');
  const size = bounds.getSize(new THREE.Vector3());
  const extent = Math.max(size.x, size.y, size.z);
  if (!Number.isFinite(extent) || extent <= 0) throw new Error('The generated assembly has zero-size geometry.');
  S.modelRoot.scale.multiplyScalar(4 / extent);
  S.modelRoot.updateMatrixWorld(true);
  const scaledBounds = new THREE.Box3().setFromObject(S.modelRoot);
  S.modelRoot.position.z += GROUND_PLANE_Y - scaledBounds.min.z;
  S.modelRoot.updateMatrixWorld(true);
  const normalized = new THREE.Box3().setFromObject(S.modelRoot);
  S.originalBounds = normalized.clone();
  const target = normalized.getCenter(new THREE.Vector3());
  const radius = Math.max(normalized.getBoundingSphere(new THREE.Sphere()).radius, .1);
  const cameraDirection = new THREE.Vector3(2.2, -3.0, 2.1).normalize();
  camera.up.set(0,0,1);
  camera.position.copy(target).add(cameraDirection);
  camera.lookAt(target); camera.updateMatrixWorld(true);
  const cameraRight = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0).normalize();
  const cameraUp = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1).normalize();
  const halfSize = {width:0,height:0,depth:0};
  for (let i=0;i<8;i++) {
    const corner = new THREE.Vector3(i&1 ? normalized.max.x : normalized.min.x, i&2 ? normalized.max.y : normalized.min.y, i&4 ? normalized.max.z : normalized.min.z).sub(target);
    halfSize.width=Math.max(halfSize.width,Math.abs(corner.dot(cameraRight)));
    halfSize.height=Math.max(halfSize.height,Math.abs(corner.dot(cameraUp)));
    halfSize.depth=Math.max(halfSize.depth,Math.abs(corner.dot(cameraDirection)));
  }
  const verticalHalfFov=THREE.MathUtils.degToRad(camera.fov/2);
  const horizontalHalfFov=Math.atan(Math.tan(verticalHalfFov)*camera.aspect);
  const distance=Math.max(halfSize.height/Math.tan(verticalHalfFov),halfSize.width/Math.tan(horizontalHalfFov))+halfSize.depth;
  controls.object.up.set(0,0,1);
  controls.target.copy(target);
  camera.near=Math.max((distance-halfSize.depth)/1000,.001);
  camera.far=Math.max(distance+halfSize.depth+radius*4,100);
  camera.position.copy(target).addScaledVector(cameraDirection,Math.max(distance*1.12,radius*1.15,.1));
  camera.lookAt(target); camera.updateProjectionMatrix(); controls.minDistance=radius*.12; controls.maxDistance=radius*25; controls.update();
  S.cameraSnapshot={position:camera.position.clone(),target:controls.target.clone(),near:camera.near,far:camera.far,minDistance:controls.minDistance,maxDistance:controls.maxDistance};
}

function captureCameraView() {
  return {position:camera.position.clone(),target:controls.target.clone(),near:camera.near,far:camera.far,
    minDistance:controls.minDistance,maxDistance:controls.maxDistance};
}

function restoreCameraView(view) {
  if (!view) return;
  camera.position.copy(view.position); camera.near=view.near; camera.far=view.far;
  controls.target.copy(view.target); controls.minDistance=view.minDistance; controls.maxDistance=view.maxDistance;
  camera.updateProjectionMatrix(); controls.update();
}

function frameCameraToBounds(bounds, margin=1.18) {
  if (!bounds || bounds.isEmpty()) return false;
  const target=bounds.getCenter(new THREE.Vector3());
  const radius=Math.max(bounds.getBoundingSphere(new THREE.Sphere()).radius,.1);
  const cameraDirection=camera.position.clone().sub(controls.target);
  if (cameraDirection.lengthSq()<1e-8) cameraDirection.set(2.2,-3,2.1);
  cameraDirection.normalize();
  camera.position.copy(target).add(cameraDirection);
  camera.lookAt(target); camera.updateMatrixWorld(true);
  const cameraRight=new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld,0).normalize();
  const cameraUp=new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld,1).normalize();
  const halfSize={width:0,height:0,depth:0};
  for (let i=0;i<8;i++) {
    const corner=new THREE.Vector3(i&1?bounds.max.x:bounds.min.x,i&2?bounds.max.y:bounds.min.y,i&4?bounds.max.z:bounds.min.z).sub(target);
    halfSize.width=Math.max(halfSize.width,Math.abs(corner.dot(cameraRight)));
    halfSize.height=Math.max(halfSize.height,Math.abs(corner.dot(cameraUp)));
    halfSize.depth=Math.max(halfSize.depth,Math.abs(corner.dot(cameraDirection)));
  }
  const verticalHalfFov=THREE.MathUtils.degToRad(camera.fov/2);
  const horizontalHalfFov=Math.atan(Math.tan(verticalHalfFov)*Math.max(camera.aspect,.01));
  const fitDistance=Math.max(halfSize.height/Math.tan(verticalHalfFov),halfSize.width/Math.tan(horizontalHalfFov))+halfSize.depth;
  const distance=Math.max(fitDistance*margin,radius*1.15,.1);
  controls.target.copy(target);
  camera.near=Math.max((distance-halfSize.depth)/1000,.001);
  camera.far=Math.max(distance+halfSize.depth+radius*2,100);
  camera.position.copy(target).addScaledVector(cameraDirection,distance);
  camera.lookAt(target); camera.updateProjectionMatrix();
  controls.minDistance=radius*.08; controls.maxDistance=radius*25; controls.update();
  return true;
}

function frameCurrentModelBounds() {
  if (!S.modelRoot) return false;
  S.modelRoot.updateMatrixWorld(true);
  return frameCameraToBounds(new THREE.Box3().setFromObject(S.modelRoot));
}

function liftExplodedLayoutAboveGround() {
  if (!S.modelRoot || !S.components.length) return false;
  S.modelRoot.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(S.modelRoot);
  if (bounds.isEmpty()) return false;
  const axis = S.modelUpAxis === 'Z' ? 'z' : 'y';
  const size = bounds.getSize(new THREE.Vector3());
  const clearance = Math.max(size[axis] * .0125, .018);
  const lift = Math.max(0, GROUND_PLANE_Y + clearance - bounds.min[axis]);
  if (lift <= 1e-8) return false;
  const rootScale = Math.max(Math.abs(S.modelRoot.scale[axis]), 1e-8);
  for (const record of S.components) record.object.position[axis] += lift / rootScale;
  S.modelRoot.updateMatrixWorld(true);
  return true;
}

function frameTrainingEnvelope() {
  if (!S.modelRoot || !S.components.length) return false;
  const saved=S.components.map(record=>[record,record.object.position.clone()]);
  const bounds=new THREE.Box3().setFromObject(S.modelRoot);
  for (const record of S.components) record.object.position.copy(getTrainingRemovalPosition(record));
  S.modelRoot.updateMatrixWorld(true);
  bounds.union(new THREE.Box3().setFromObject(S.modelRoot));
  for (const [record,position] of saved) record.object.position.copy(position);
  S.modelRoot.updateMatrixWorld(true);
  return frameCameraToBounds(bounds);
}

function finishModel({name, format, records, modelRoot, detail, recordId = null, libraryId = null, hierarchyNodes = [], upAxis = 'Y'}) {
  clearModel();
  S.modelRoot = modelRoot; S.modelName = name || 'Uploaded model'; S.components = records;
  S.hierarchyNodes = hierarchyNodes; S.modelUpAxis = upAxis;
  S.modelFormat = format; S.currentRecordId = recordId;
  S.componentById = new Map(records.map(record => [record.id, record]));
  S.modelRoot.name = S.modelName; scene.add(S.modelRoot); cloneMaterials(S.modelRoot);
  for (const record of S.components) {
    record.object.userData.break2learnComponentId ||= record.id;
    record.basePosition = record.object.position.clone(); record.baseQuaternion = record.object.quaternion.clone(); record.baseScale = record.object.scale.clone();
    record.baseVisible = record.visibleByDefault !== false;
  }
  try {
    if (upAxis === 'Z') {
      if (S.gridHelper) { S.gridHelper.rotation.x = Math.PI/2; S.gridHelper.position.set(0,0,0); }
      fitZUpModel();
    } else fitModel();
  }
  catch (error) { scene.remove(S.modelRoot); disposeObject(S.modelRoot); S.modelRoot = null; throw error; }
  for (const record of S.components) record.object.visible = record.baseVisible;
  S.modelRoot.updateMatrixWorld(true);
  S.modelBasePosition = S.modelRoot.position.clone();
  S.modelBaseQuaternion = S.modelRoot.quaternion.clone();
  S.modelBaseScale = S.modelRoot.scale.clone();
  S.modelName = name || 'Uploaded model';
  setText('#modelName', S.modelName); setText('#modelStatus', 'MODEL LOADED');
  setText('#assemblyOption', S.modelName); $('#assemblyOption').value = 'current'; $('#assemblySelect').value = libraryId || 'current'; $('#assemblySelect').disabled = false;
  setText('#modelDetails', detail || `${format} · ${records.length} selectable component${records.length === 1 ? '' : 's'}`);
  setText('#workspaceMessage', `${format} model loaded for inspection.`);
  syncModelOverlay();
  updateModelControls();
  renderTree(); renderDashboardSection(); updateInteractionDebug(); setAction('Model ready · select a component to inspect it');
  if (S.components.length) selectComponent(S.components[0].id);
}

function renderTree() {
  const tree = $('#assemblyTree'); tree.replaceChildren();
  if (!S.components.length) {
    tree.innerHTML = `<div class="tree-empty">${S.modelRoot ? 'This uploaded model is selectable as one object; it has no component manifest.' : 'No assembly loaded. Upload a Siemens NX model or another supported model to begin.'}</div>`;
    setText('#partCount', '0'); return;
  }
  const childMap = new Map();
  for (const record of S.components) {
    const key = record.parentId || '';
    if (!childMap.has(key)) childMap.set(key, []);
    childMap.get(key).push(record);
  }
  for (const node of S.hierarchyNodes) {
    const key = node.parentId || '';
    if (!childMap.has(key)) childMap.set(key, []);
    childMap.get(key).push({...node, isHierarchyNode:true});
  }
  const addRows = (parentId, depth) => {
    for (const record of childMap.get(parentId) || []) {
      if (record.isHierarchyNode) {
        const group = document.createElement('div'); group.className = 'tree-group'; group.style.paddingLeft = `${8 + depth * 12}px`;
        group.textContent = record.name; tree.appendChild(group); addRows(record.id, depth + 1); continue;
      }
      const button = document.createElement('button'); button.type = 'button'; button.className = 'tree-part';
      button.dataset.componentId = record.id; button.style.paddingLeft = `${8 + depth * 12}px`;
      const caret = document.createElement('span'); caret.className = 'tree-caret'; caret.textContent = (childMap.get(record.id)?.length ? '▾' : '·');
      const label = document.createElement('span'); label.textContent = record.name;
      button.append(caret, label); button.addEventListener('click', () => selectComponent(record.id)); tree.appendChild(button);
      addRows(record.id, depth + 1);
    }
  };
  addRows('', 0);
  setText('#partCount', String(S.components.length));
}

function trainingSelectionDecision(id) {
  if (S.assemblyMode !== 'practice') return {allowed:true,reason:'',expectedIds:[],blockingIds:[]};
  const step=S.trainingSteps[S.assemblyStepIndex];
  if (S.trainingDirection==='disassemble') {
    return getDisassemblySelectionDecision(step,id,S.practicePlaced,isPracticeComponentPresent);
  }
  const expectedIds=step?.componentIds.filter(componentId=>!S.practicePlaced.has(componentId))||[];
  if (!step) return {allowed:false,reason:'complete',expectedIds:[],blockingIds:[]};
  if (S.practicePlaced.has(id)) return {allowed:false,reason:'already-complete',expectedIds,blockingIds:[]};
  return {allowed:step.componentIds.includes(id),reason:step.componentIds.includes(id)?'':'wrong-step',expectedIds,blockingIds:[]};
}

function isTrainingComponentAllowed(id) { return trainingSelectionDecision(id).allowed; }

function trainingSelectionBlockMessage(id) {
  const step=S.trainingSteps[S.assemblyStepIndex];
  const record=S.componentById.get(id);
  const decision=trainingSelectionDecision(id);
  if (S.trainingDirection==='disassemble') {
    const name=record?.name||id;
    if (decision.reason==='complete') return 'This disassembly is complete. Restart it to remove parts again.';
    if (decision.reason==='already-removed') return `${name} has already been removed in this exercise.`;
    if (decision.reason==='dependencies-removed') {
      const required=decision.blockingIds.map(requiredId=>S.componentById.get(requiredId)?.name||requiredId).join(', ');
      return `Cannot remove ${name} yet. Keep ${required} installed until the active removal step.`;
    }
    const expected=decision.expectedIds.map(expectedId=>S.componentById.get(expectedId)?.name||expectedId).join(', ');
    return `${name} is not removable in this step. Remove ${expected||'the active part'} first: ${step?.instruction||'follow the disassembly order.'}`;
  }
  const expected=decision.expectedIds.map(expectedId=>S.componentById.get(expectedId)?.name||expectedId).join(', ');
  return step
    ? `${record?.name||id} is locked for this assembly step. Work on ${expected||'the current step'} first: ${step.instruction}`
    : 'This exercise is complete. Restart it to move another component.';
}

function reportTrainingSelectionBlock(id) {
  const message=trainingSelectionBlockMessage(id);
  setText('#assemblyLearningFeedback',message);
  setAction(`${S.trainingDirection==='disassemble'?'Removal blocked':'Assembly step locked'}: ${message}`);
  return false;
}

function reportTrainingActionBlock() {
  const message='That control is unavailable during Practice. Move the active part along its guide and release to validate it.';
  setText('#assemblyLearningFeedback',message); setAction(`Gesture not permitted in current mode: ${message}`);
  return false;
}

function selectComponent(id) {
  const record = S.componentById.get(id); if (!record) return false;
  if (!isTrainingComponentAllowed(id)) return reportTrainingSelectionBlock(id);
  S.selectedId = id;
  if (S.selectionHelper) { scene.remove(S.selectionHelper); S.selectionHelper.geometry.dispose(); S.selectionHelper.material.dispose(); }
  S.selectionHelper = new THREE.BoxHelper(record.object, 0x78a4ff); scene.add(S.selectionHelper);
  syncSelectionHelperVisibility();
  $$('.tree-part').forEach(button => button.classList.toggle('selected', button.dataset.componentId === id));
  setText('#selectedName', record.name); setText('#selectedDescription', componentDescription(record));
  const tags = $('#selectedTags'); tags.replaceChildren();
  const materials = [...new Set((record.bodies || []).map(body => body.metadata?.material?.alternate_name || body.metadata?.material?.category).filter(Boolean))];
  for (const label of [record.category, record.bodyCount != null ? `${record.bodyCount} body${record.bodyCount === 1 ? '' : 'ies'}` : null, ...materials.slice(0, 2), record.geometryStatus && record.geometryStatus !== 'exported' ? record.geometryStatus.replaceAll('_', ' ') : null].filter(Boolean)) {
    const tag = document.createElement('span'); tag.textContent = label; tags.appendChild(tag);
  }
  if (S.assemblyMode === 'practice' && $('#practiceComponentSelect')) $('#practiceComponentSelect').value = id;
  updateModelControls();
  updateInteractionDebug(); setAction(`Selected ${record.name}`);
  return true;
}

function clearComponentSelection() {
  S.selectedId=null;
  if (S.selectionHelper) { scene.remove(S.selectionHelper); S.selectionHelper.geometry.dispose(); S.selectionHelper.material.dispose(); S.selectionHelper=null; }
  $$('.tree-part').forEach(button=>button.classList.remove('selected'));
  setText('#selectedName','Nothing selected');
  setText('#selectedDescription','Move the hand cursor over a component and pinch to select it.');
  $('#selectedTags').replaceChildren();
  S.suppressPracticeAutoSelect=true;
  try { updateModelControls(); } finally { S.suppressPracticeAutoSelect=false; }
  updateInteractionDebug();
}

function componentDescription(record) {
  const lines = [record.description || 'Imported component available for selection and manipulation.'];
  if (record.material) lines.push(`Material: ${record.material}`);
  if (record.definitionId) lines.push(`Part definition: ${record.definitionId}`);
  if (record.ballCount) lines.push(`Grouped component: ${record.ballCount} bearing balls`);
  if (record.identity) lines.push(`Occurrence: ${record.identity}`);
  if (record.geometryStatus && record.geometryStatus !== 'exported') lines.push(`Geometry: ${record.geometryStatus.replaceAll('_', ' ')}`);
  for (const warning of record.warnings || []) if (warning.message) lines.push(`Import warning: ${warning.message}`);
  const bodyMetadata = (record.bodies || []).map(body => body.metadata || {});
  for (const body of record.bodies || []) if (body.export_error) lines.push(`Body export warning: ${body.export_error}`);
  const density = bodyMetadata.map(metadata => metadata.density_kg_m3).find(value => Number.isFinite(value));
  if (density != null) lines.push(`Density: ${density} kg/m³`);
  const transform = record.localTransform;
  if (Array.isArray(transform) && transform.length === 4 && transform.every(row => Array.isArray(row) && row.length === 4)) {
    lines.push(`Local origin: ${transform.slice(0, 3).map(row => Number(Number(row[3]).toFixed(3))).join(', ')}`);
  }
  const bounds = record.boundingBox;
  if (bounds?.size?.every(Number.isFinite)) lines.push(`Local bounds: ${bounds.size.map(value => Number(value.toFixed(3))).join(' × ')}`);
  return lines.join(' · ');
}

function syncSelectionHelperVisibility() {
  const record = S.selectedId ? S.componentById.get(S.selectedId) : null;
  let node = record?.object || null;
  let visible = Boolean(node);
  while (node && visible) { visible = node.visible !== false; node = node.parent; }
  if (S.selectionHelper) S.selectionHelper.visible = visible;
}

function isObjectWithinOccurrence(object, occurrence) {
  for(let node=object;node;node=node.parent) if(node===occurrence) return true;
  return false;
}

function componentResolutionFromObject(object) {
  const markerChain=[];
  for(let node=object;node;node=node.parent) {
    const markerId=node.userData?.break2learnComponentId;
    if(!markerId) continue;
    const candidate=S.componentById.get(markerId)||null;
    const occurrenceMatch=Boolean(candidate&&isObjectWithinOccurrence(object,candidate.object));
    markerChain.push({nodeName:node.name||node.type,nodeId:node.uuid,markerId,registered:Boolean(candidate),occurrenceMatch});
    if(candidate&&occurrenceMatch) return {record:candidate,markerChain,resolution:'registered-marker'};
  }
  for(let node=object;node;node=node.parent) {
    const record=S.components.find(item=>item.object===node);
    if(record) return {record,markerChain,resolution:'registered-occurrence-parent'};
  }
  return {record:null,markerChain,resolution:'unresolved'};
}

function handPointToNdc(position) {
  if(!position||!Number.isFinite(position.x)||!Number.isFinite(position.y))return null;
  if(S.trackingOn&&S.primaryHand?.[8]&&S.lastHandViewport
    &&Number.isFinite(S.lastHandViewport.ndcX)&&Number.isFinite(S.lastHandViewport.ndcY)) {
    return new THREE.Vector2(S.lastHandViewport.ndcX,S.lastHandViewport.ndcY);
  }
  const mapped=mapHandLandmarkToViewport(position,$('#viewport').getBoundingClientRect(),renderer.domElement.getBoundingClientRect(),true,currentHandCursorMovement());
  return mapped ? new THREE.Vector2(mapped.ndcX,mapped.ndcY) : null;
}

function isObjectEffectivelyVisible(object) {
  let node=object;
  while (node) { if (node.visible===false) return false; node=node.parent; }
  return true;
}

function raycastModelAt(ndc,{captureDetails=false,updateDebug=true}={}) {
  if (!ndc) { S.lastRaycastHit=false; S.lastRaycastComponentId=null; if(updateDebug)updateInteractionDebug(); return {hits:[],record:null,hitDetails:[]}; }
  if (!S.modelRoot) {
    S.lastRaycastHit = false; S.lastRaycastComponentId=null; if(updateDebug)updateInteractionDebug();
    return {hits: [], record: null,hitDetails:[]};
  }
  raycaster.setFromCamera(ndc, camera);
  const hits = raycaster.intersectObject(S.modelRoot, true);
  const candidates=[], hitDetails=[];
  for (const hit of hits) {
    const meshVisible=isObjectEffectivelyVisible(hit.object);
    const resolution=componentResolutionFromObject(hit.object);
    const candidate=resolution.record;
    const occurrenceVisible=Boolean(candidate&&isObjectEffectivelyVisible(candidate.object));
    const allowed=Boolean(candidate&&isTrainingComponentAllowed(candidate.id));
    if(captureDetails&&(hitDetails.length<20||candidate)) {
      const materials=(Array.isArray(hit.object.material)?hit.object.material:[hit.object.material]).filter(Boolean);
      const materialState=materials.map(material=>({name:material.name||'',opacity:material.opacity,transparent:Boolean(material.transparent),visible:material.visible!==false,depthWrite:material.depthWrite}));
      hitDetails.push({meshId:hit.object.uuid,meshName:hit.object.name||'',meshType:hit.object.type,
      distance:Number(hit.distance.toFixed(3)),directMarkerId:hit.object.userData?.break2learnComponentId||null,
      markerIds:resolution.markerChain.map(item=>item.markerId),markerChain:resolution.markerChain,
      resolvedOccurrenceId:candidate?.id||null,registered:Boolean(candidate),meshVisible,occurrenceVisible,practiceAllowed:allowed,
      point:{x:Number(hit.point.x.toFixed(3)),y:Number(hit.point.y.toFixed(3)),z:Number(hit.point.z.toFixed(3))},
      materialState,reason:!meshVisible?'mesh hidden':!candidate?'no registered occurrence ancestor':!occurrenceVisible?'registered occurrence hidden':!allowed?trainingSelectionBlockMessage(candidate.id):'eligible occurrence'});
    }
    if(!meshVisible||!candidate||!occurrenceVisible) continue;
    candidates.push({id:candidate.id,record:candidate,hit});
  }
  const chosen=chooseRaycastOccurrenceCandidate(candidates,isTrainingComponentAllowed,S.assemblyMode);
  const record=chosen?.record||null;
  S.lastRaycastHit=Boolean(record); S.lastRaycastComponentId=record?.id||null;
  if(updateDebug)updateInteractionDebug();
  return {hits, record,hitDetails};
}

function pickAtPointer(event) {
  if (!S.modelRoot || event.button !== 0) return;
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
  const {record} = raycastModelAt(pointer);
  if (record) selectComponent(record.id);
}

function setExploded(value) {
  if (S.assemblyMode === 'practice') {
    setText('#assemblyLearningFeedback', 'Explode and collapse are paused during ordered practice. Use the current step’s placement or removal target.');
    return;
  }
  if (!S.modelRoot || !S.components.length || S.exploded === value) return;
  if (value) S.explodeCameraState=captureCameraView();
  if (value) stopMechanismRun();
  releaseComponent({announce: false});
  S.exploded = value;
  restoreComponentTransforms();
  if (value) {
    const assemblyBounds = new THREE.Box3().setFromObject(S.modelRoot);
    const assemblyCenter = assemblyBounds.getCenter(new THREE.Vector3());
    const size = assemblyBounds.getSize(new THREE.Vector3());
    const offsetDistance = Math.max(size.x, size.y, size.z, .1) * .14;
    const hasAuthoredPlacements = S.components.every(record => record.explodedPosition?.isVector3);
    if (hasAuthoredPlacements) {
      for (const record of S.components) record.object.position.copy(record.explodedPosition);
    } else {
    const offsets = S.components.map((record, index) => {
      record.object.updateWorldMatrix(true, false);
      const componentBounds = new THREE.Box3().setFromObject(record.object);
      const componentCenter = componentBounds.isEmpty()
        ? record.object.getWorldPosition(new THREE.Vector3())
        : componentBounds.getCenter(new THREE.Vector3());
      const direction = componentCenter.sub(assemblyCenter);
      if (direction.lengthSq() < 1e-8) direction.set(Math.cos(index * 2.399), .22, Math.sin(index * 2.399));
      direction.normalize().multiplyScalar(offsetDistance);
      const parentMatrix = record.object.parent?.matrixWorld.clone() || new THREE.Matrix4();
      const inverseParent = parentMatrix.clone().invert();
      const worldBase = record.basePosition.clone().applyMatrix4(parentMatrix);
      const movedLocal = worldBase.add(direction).applyMatrix4(inverseParent);
      return {record, position: movedLocal};
    });
    offsets.forEach(({record, position}) => record.object.position.copy(position));
    }
    liftExplodedLayoutAboveGround();
    S.modelRoot.updateMatrixWorld(true);
    frameCurrentModelBounds();
  } else {
    restoreCameraView(S.explodeCameraState);
    S.explodeCameraState=null;
  }
  S.separated = value ? new Set(S.components.map(record => record.id)) : new Set();
  S.modelRoot.updateMatrixWorld(true); S.selectionHelper?.update();
  updateModelControls(); updateMetrics();
  setAction(value ? 'Components exploded from their original transforms' : 'Components returned to their original transforms');
}

function restoreComponentTransforms() {
  for (const record of S.components) {
    record.object.position.copy(record.basePosition);
    record.object.quaternion.copy(record.baseQuaternion);
    record.object.scale.copy(record.baseScale);
  }
  S.mechanismController?.reset();
  S.motionController?.reset();
  S.modelRoot?.updateMatrixWorld(true);
  S.selectionHelper?.update();
}

function isRecordAncestor(ancestorId, record) {
  let parentId = record.parentId;
  while (parentId) {
    if (parentId === ancestorId) return true;
    parentId = S.componentById.get(parentId)?.parentId || null;
  }
  return false;
}

function restoreComponentVisibility() {
  for (const record of S.components) record.object.visible = record.baseVisible !== false;
  S.modelRoot?.updateMatrixWorld(true);
  syncSelectionHelperVisibility();
}

function hideSelectedComponent() {
  if (S.assemblyMode === 'practice') return reportTrainingActionBlock();
  const record = S.componentById.get(S.selectedId);
  if (!record) return;
  releaseComponent({announce: false});
  record.object.visible = false;
  syncSelectionHelperVisibility();
  S.selectionHelper?.update();
  setAction(`Hidden ${record.name}`);
}

function isolateSelectedComponent() {
  if (S.assemblyMode === 'practice') return reportTrainingActionBlock();
  const selected = S.componentById.get(S.selectedId);
  if (!selected) return;
  releaseComponent({announce: false});
  for (const record of S.components) {
    const related = record.id === selected.id || isRecordAncestor(record.id, selected) || isRecordAncestor(selected.id, record);
    record.object.visible = related && record.baseVisible !== false;
  }
  S.modelRoot.updateMatrixWorld(true); S.selectionHelper?.update(); syncSelectionHelperVisibility();
  setAction(`Isolated ${selected.name}`);
}

function showAllComponents() {
  if (S.assemblyMode === 'practice') return reportTrainingActionBlock();
  if (!S.modelRoot) return;
  restoreComponentVisibility();
  S.selectionHelper?.update();
  setAction('All components restored to their source visibility');
}

function restoreSelectedComponent() {
  if (S.assemblyMode === 'practice') return reportTrainingActionBlock();
  const record = S.componentById.get(S.selectedId);
  if (!record) return;
  releaseComponent({announce: false});
  record.object.position.copy(record.basePosition);
  record.object.quaternion.copy(record.baseQuaternion);
  record.object.scale.copy(record.baseScale);
  S.separated.delete(record.id);
  S.modelRoot.updateMatrixWorld(true); S.selectionHelper?.update();
  updateMetrics(); updateInteractionDebug();
  setAction(`Restored ${record.name} to its original transform`);
}

function setSection(value) {
  if (!S.modelRoot) return;
  releaseComponent({announce: false});
  S.section = value; renderer.localClippingEnabled = value;
  if (value) {
    const bounds = new THREE.Box3().setFromObject(S.modelRoot);
    const center = bounds.getCenter(new THREE.Vector3());
    S.sectionPlane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), center.x);
  }
  S.modelRoot.traverse(node => {
    if (!node.isMesh || !node.material) return;
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    for (const material of materials) material.clippingPlanes = value ? [S.sectionPlane] : [];
  });
  updateModelControls();
  setAction(value ? 'Section clipping active · no cut cap is generated' : 'Section clipping cleared');
}

function reassemble() {
  if (S.assemblyMode === 'practice') return reportTrainingActionBlock();
  if (!S.modelRoot) return;
  if (S.modelBasePosition) S.modelRoot.position.copy(S.modelBasePosition);
  if (S.modelBaseQuaternion) S.modelRoot.quaternion.copy(S.modelBaseQuaternion);
  if (S.modelBaseScale) S.modelRoot.scale.copy(S.modelBaseScale);
  restoreComponentTransforms();
  restoreComponentVisibility();
  S.separated.clear(); S.exploded = false;
  if (S.explodeCameraState) restoreCameraView(S.explodeCameraState);
  S.explodeCameraState=null;
  S.handMove = null; controls.enabled = true; setText('#dragStatus', 'IDLE');
  updateModelControls(); updateMetrics(); updateInteractionDebug();
  setAction('Original component transforms restored');
}

function resetView() {
  if (S.assemblyMode === 'practice') return reportTrainingActionBlock();
  if (!S.cameraSnapshot) return false;
  reassemble(); if (S.section) setSection(false);
  camera.position.copy(S.cameraSnapshot.position); camera.near = S.cameraSnapshot.near; camera.far = S.cameraSnapshot.far;
  controls.target.copy(S.cameraSnapshot.target); controls.minDistance = S.cameraSnapshot.minDistance; controls.maxDistance = S.cameraSnapshot.maxDistance;
  camera.updateProjectionMatrix(); controls.update(); setAction('Initial model view restored');
  return true;
}

function resetCameraView() {
  if (!S.cameraSnapshot) return false;
  camera.position.copy(S.cameraSnapshot.position); camera.near = S.cameraSnapshot.near; camera.far = S.cameraSnapshot.far;
  controls.target.copy(S.cameraSnapshot.target); controls.minDistance = S.cameraSnapshot.minDistance; controls.maxDistance = S.cameraSnapshot.maxDistance;
  camera.updateProjectionMatrix(); controls.update(); setAction('Camera view reset');
  return true;
}

function materialFor(color) {
  const c = Array.isArray(color) ? new THREE.Color(color[0], color[1], color[2]) : new THREE.Color(0x7892b9);
  return new THREE.MeshStandardMaterial({color: c, metalness: .42, roughness: .34});
}

function loadStepResponse(data, originalName, {recordId = null} = {}) {
  if (!Array.isArray(data.parts) || !data.parts.length) throw new Error('The STEP bridge returned no geometry.');
  const root = new THREE.Group(); const model = new THREE.Group(); model.name = 'STEP model'; root.add(model);
  for (const part of data.parts) {
    const vertices = part.mesh?.vertices || []; const faces = part.mesh?.faces || [];
    if (!vertices.length || !faces.length) continue;
    const positions = [];
    for (const face of faces) for (const index of face) { const vertex = vertices[index]; if (vertex) positions.push(...vertex); }
    if (!positions.length) continue;
    const geometry = new THREE.BufferGeometry(); geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3)); geometry.computeVertexNormals();
    const color = part.material?.color || [.45, .58, .78];
    model.add(new THREE.Mesh(geometry, materialFor(color)));
  }
  if (!model.children.length) throw new Error('The STEP file had no usable solid geometry.');
  const record = {id: 'step-model', name: data.name || originalName, description: 'STEP geometry loaded as one selectable model. This import does not provide reliable NX assembly identities or transforms.', category: 'STEP model', object: model, parentId: null, bodyCount: data.parts.length};
  finishModel({name: data.name || originalName, format: 'STEP/STP', records: [record], modelRoot: root, detail: `STEP · ${data.parts.length} solid mesh${data.parts.length === 1 ? '' : 'es'} · assembly hierarchy unavailable`, recordId});
}

function flattenManifest(items, parentId = null, result = []) {
  for (const item of items || []) {
    result.push({id: item.id, name: item.name || item.id, description: item.description || '', category: item.category || 'NX component', parentId, bodyCount: item.body_count ?? null, nodeId: item.node_id || item.id, identity: item.identity || '', journalIdentifier: item.journal_identifier || '', prototypeIdentity: item.prototype_identity || '', localTransform: item.local_transform || null, geometryStatus: item.geometry_status || 'unknown', visibleByDefault: item.visible_by_default !== false, suppressed: item.suppressed === true, warnings: Array.isArray(item.warnings) ? item.warnings : [], bodies: Array.isArray(item.bodies) ? item.bodies : [], boundingBox: item.bounding_box || null});
    flattenManifest(item.children || [], item.id, result);
  }
  return result;
}

function markManifestComponents(asset, records) {
  const byNode = new Map(records.map(record => [record.nodeId, record.id]));
  const walk = (node, inheritedId = null) => {
    const activeId = byNode.get(node.name) || inheritedId;
    if (activeId) node.userData.break2learnComponentId = activeId;
    for (const child of node.children) walk(child, activeId);
  };
  walk(asset);
  const missing = records.filter(record => !asset.getObjectByName(record.nodeId));
  if (missing.length) throw new Error(`NX conversion manifest refers to missing geometry node(s): ${missing.map(item => item.name).join(', ')}.`);
}

async function loadNxBlob(manifest, sceneBlob, name, recordId = null) {
  if (!manifest || !Array.isArray(manifest.components) || !manifest.components.length) throw new Error('NX conversion returned no component manifest.');
  if (!sceneBlob) throw new Error('NX conversion completed without a GLB scene file.');
  const sceneUrl = URL.createObjectURL(sceneBlob);
  let asset;
  try { asset = (await new GLTFLoader().loadAsync(sceneUrl)).scene; } finally { URL.revokeObjectURL(sceneUrl); }
  const records = flattenManifest(manifest.components);
  markManifestComponents(asset, records);
  const root = new THREE.Group(); root.add(asset);
  const finalRecords = records.map(item => {
    const object = asset.getObjectByName(item.nodeId);
    return {...item, object};
  });
  const nxRelease = manifest.nx_version || '2606';
  const nxLabel = `Designcenter ${nxRelease}`;
  const warningCount = Array.isArray(manifest.warnings) ? manifest.warnings.length : 0;
  const firstWarning = manifest.warnings?.[0];
  const warningDetail = firstWarning ? ` · ${String(firstWarning.path || 'NX').slice(0, 50)}: ${String(firstWarning.message || 'import warning').slice(0, 100)}` : '';
  const completeness = manifest.complete === false ? ` · PARTIAL IMPORT · ${warningCount} warning${warningCount === 1 ? '' : 's'}${warningDetail}` : '';
  finishModel({name, format: `${nxLabel} native conversion`, records: finalRecords, modelRoot: root, detail: `${manifest.model_type === 'assembly' ? `${nxLabel} assembly` : `${nxLabel} part`} · ${records.length} component occurrence${records.length === 1 ? '' : 's'} · ${manifest.units || 'source units'}${completeness}`, recordId});
  setAction(manifest.complete === false ? `NX geometry loaded with ${warningCount} incomplete reference or export warning${warningCount === 1 ? '' : 's'}` : 'NX geometry and component manifest loaded');
}

async function loadNxResponse(data, originalName, {recordId = null} = {}) {
  if (!data.scene_url) throw new Error('NX conversion completed without a GLB scene file.');
  const response = await fetch(`${CAD_API}${data.scene_url}`);
  if (!response.ok) throw new Error('The NX GLB geometry could not be downloaded from the local bridge.');
  const sceneBlob = await response.blob();
  await loadNxBlob(data.manifest, sceneBlob, data.name || originalName, recordId);
  return sceneBlob;
}

function loadDirectModel(asset, name, format, recordId = null) {
  const root = new THREE.Group(); const component = new THREE.Group(); component.name = 'uploaded-model'; component.add(asset); root.add(component);
  const record = {id: 'uploaded-model', name, description: 'The uploaded geometry is selectable as one model because this file did not provide a verified component manifest.', category: format, object: component, parentId: null, isWholeModel: true};
  finishModel({name, format, records: [record], modelRoot: root, detail: `${format} · one selectable model`, recordId});
}

function loadScrewJackAssembly() { return loadAssemblyLibrary('screw-jack'); }

async function loadAssemblyLibrary(id) {
  try {
    clearError();
    const entry = ASSEMBLY_BY_ID.get(id);
    if (!entry) throw new Error(`Unknown assembly library item: ${id}`);
    if (id === 'screw-jack') {
      const training = ASSEMBLY_TRAINING[id];
      const assembly = createScrewJackAssembly(THREE);
      finishModel({
        name:'BREAK2LEARN Screw Jack Assembly', format:'Procedural Three.js', libraryId:id,
        records:assembly.records, modelRoot:assembly.root, hierarchyNodes:assembly.hierarchyNodes, upAxis:'Z',
        detail:`${assembly.definitions.length} unique part definitions · ${assembly.physicalOccurrences} physical occurrences · ${assembly.logicalComponents} selectable components · mm · Tr20 × 4 · 40 mm travel`
      });
      S.assemblyId = id;
      S.assemblySpec = {id, title:entry.title, overallDimensions:{}, dimensionsText:entry.dimensions, bom:assembly.bom, definitions:assembly.definitions,
        assemblySequence:training.assembly, practiceToleranceMm:training.toleranceMm,
        engineeringNotes:assembly.diagnostics.map(item=>item.detail)};
      for (const record of S.components) record.targetPosition = record.object.position.clone();
      S.trainingDirection = 'assemble'; S.assemblyMode = 'learn'; S.assemblyStepIndex = 0; S.practicePlaced.clear();
      S.trainingSteps = buildTrainingSteps('learn', S.trainingDirection);
      refreshMechanicalInteractions();
      S.mechanismController = assembly.controller;
      S.screwJackDiagnostics = assembly.diagnostics;
      S.screwJackAssemblyData = assembly.assemblyJson;
      S.screwJackExplodedData = assembly.explodedJson;
      updateModelControls(); updateScrewJackTravelReadout(); beginAssemblyPractice();
      setAction('Screw jack assembly ready · use the screw controls for 4 mm per revolution');
      return;
    }
    const spec = await fetchAssemblySpec(id);
    const assembly = buildAssemblyFromSpec(THREE, spec);
    finishModel({
      name:`BREAK2LEARN ${entry.title}`, format:'Procedural Three.js', libraryId:id,
      records:assembly.records, modelRoot:assembly.root, hierarchyNodes:assembly.hierarchyNodes, upAxis:'Z',
      detail:`${spec.definitions.length} unique part definitions · ${spec.occurrences.length} physical occurrences · mm · ${entry.dimensions}`
    });
    S.assemblyId = id;
    S.assemblySpec = spec;
    S.motionController = assembly.controller;
    for (const record of S.components) record.targetPosition = record.object.position.clone();
    S.assemblyStepIndex = 0; S.practicePlaced.clear(); S.assemblyMode = 'learn'; S.trainingDirection = 'assemble';
    S.trainingSteps = buildTrainingSteps('learn', S.trainingDirection);
    refreshMechanicalInteractions();
    updateModelControls(); beginAssemblyPractice();
    setAction(`${entry.title} loaded · ${spec.occurrences.length} separately selectable occurrences`);
  } catch (error) {
    showError(`The ${ASSEMBLY_BY_ID.get(id)?.title || 'assembly'} could not be created: ${error.message}`);
    console.error('[BREAK2LEARN] Assembly library load failed', {id, error});
    $('#assemblySelect').value = S.assemblyId || 'current';
  }
}

function buildTrainingSteps(mode = S.assemblyMode, direction = S.trainingDirection) {
  const plan = ASSEMBLY_TRAINING[S.assemblyId];
  if (!plan) return [];
  const source = direction === 'disassemble' ? plan.disassembly : plan.assembly;
  const anchors = new Set(plan.anchors || []);
  return source.map(step => ({...step, componentIds:step.componentIds.filter(id => !(mode === 'practice' && direction === 'assemble' && anchors.has(id)))}))
    .filter(step => mode !== 'practice' || step.componentIds.length);
}

function refreshMechanicalInteractions() {
  const definitions=S.assemblySpec?.definitions||S.screwJackAssemblyData?.definitions||[];
  const audit=auditAssemblyInteractions(S.assemblyId,S.components,definitions);
  if (audit.errors.length) throw new Error(`Mechanical interaction map is invalid: ${audit.errors.join('; ')}`);
  S.interactionById=new Map(audit.interactions.map(interaction=>[interaction.occurrenceId,interaction]));
}

function interactionForPractice(record, step = S.trainingSteps[S.assemblyStepIndex]) {
  const base = S.interactionById.get(record.id);
  if (!base) return null;
  if (!step?.requiresPresent?.length) return base;
  return {...base,dependencyIds:[...new Set([...base.dependencyIds,...step.requiresPresent])],
    contactIds:[...new Set([...base.contactIds,...step.requiresPresent])]};
}

function isPracticeComponentPresent(id) {
  if (S.trainingDirection === 'assemble') {
    const anchors = new Set(ASSEMBLY_TRAINING[S.assemblyId]?.anchors || []);
    return anchors.has(id) || S.practicePlaced.has(id);
  }
  return !S.practicePlaced.has(id);
}

function practiceMateBlock(record, interaction) {
  if (!interaction?.requiredMateIds?.length) return '';
  const missing = interaction.requiredMateIds.filter(id=>!isPracticeComponentPresent(id));
  if (!missing.length) return '';
  const names = missing.map(id=>S.componentById.get(id)?.name || id).join(', ');
  return `${record.name} is waiting for its mating component${missing.length===1?'':'s'}: ${names}.`;
}

function practiceAxisInAssembly(record, interaction) {
  return new THREE.Vector3(...interaction.axisLocal).applyQuaternion(record.baseQuaternion).normalize();
}

function buildPracticeViewportPath(record, path, origin) {
  if (!camera || !path?.segments?.length) return null;
  const parent=record.object.parent;
  parent?.updateWorldMatrix(true,false);
  camera.updateWorldMatrix(true,false);
  const right=new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld,0).normalize();
  const up=new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld,1).normalize();
  const viewDirection=camera.getWorldDirection(new THREE.Vector3()).normalize();
  const directions=path.segments.map(segment=>{
    const from=new THREE.Vector3(...segment.from);
    const to=new THREE.Vector3(...segment.to);
    if (parent) { parent.localToWorld(from); parent.localToWorld(to); }
    const fromWorld=from.clone(); const toWorld=to.clone();
    from.project(camera); to.project(camera);
    let x=to.x-from.x, y=to.y-from.y;
    if (Math.hypot(x,y)<1e-4) {
      const worldDelta=toWorld.sub(fromWorld);
      x=worldDelta.dot(right); y=worldDelta.dot(up);
      if (Math.hypot(x,y)<1e-8) {
        const depth=worldDelta.dot(viewDirection);
        const distance=Math.max(camera.position.distanceTo(fromWorld),.01);
        y=Math.sign(depth||1)*worldDelta.length()/(distance*Math.tan(THREE.MathUtils.degToRad(camera.fov/2)));
      }
    }
    return {x,y};
  });
  return orientViewportPathForOrigin(normalizeViewportPath(directions),origin,
    isPresentationAssembly() ? .45 : .08);
}

function isPresentationAssembly() {
  return S.assemblyId==='screw-jack'||S.assemblyId==='flange-coupling'
    || /flange\s+coupling/i.test(String(S.assemblySpec?.title||S.modelName||''));
}

function practiceDragTravelSpan(origin, path) {
  const defaults=DEFAULT_GESTURE_SETTINGS.dragSpeed*DEFAULT_GESTURE_SETTINGS.movementSensitivity;
  const sensitivity=(S.gestureSettings.dragSpeed*S.gestureSettings.movementSensitivity)/defaults;
  const presentation=isPresentationAssembly();
  let span=presentation
    ?THREE.MathUtils.clamp(.36/Math.max(sensitivity,.01),.28,.65)
    :THREE.MathUtils.clamp(.9/Math.max(sensitivity,.01),.55,1.35);
  if (!origin || !path?.segments?.length) return span;
  const available=viewportPathAvailableScale(origin,path);
  if (Number.isFinite(available)) {
    const room=Math.max(.01,available*.9);
    span=presentation?Math.min(span,Math.max(.18,room)):Math.min(span,room);
  }
  return span;
}

function unrestrictedDragGain() {
  const defaults=DEFAULT_GESTURE_SETTINGS.dragSpeed*DEFAULT_GESTURE_SETTINGS.movementSensitivity;
  const sensitivity=(S.gestureSettings.dragSpeed*S.gestureSettings.movementSensitivity)/defaults;
  return THREE.MathUtils.clamp(sensitivity,.5,2);
}

function buildPracticeInteractionPath(record, start, target, interaction) {
  const axis=practiceAxisInAssembly(record,interaction).toArray();
  const engagementLength=interaction.engagementLengthMm||6;
  if (S.trainingDirection!=='disassemble') return buildConstrainedPath(start.toArray(),target.toArray(),axis,engagementLength);
  return buildRemovalPath(start.toArray(),target.toArray(),axis,interaction.removalAxisSign,engagementLength);
}

function practiceOrientationError(record, interaction) {
  if (['threaded-fastener','threaded-shaft'].includes(interaction?.behavior)) {
    const axis = new THREE.Vector3(...interaction.axisLocal);
    const expected = axis.clone().applyQuaternion(record.baseQuaternion).normalize();
    const actual = axis.clone().applyQuaternion(record.object.quaternion).normalize();
    return THREE.MathUtils.radToDeg(Math.acos(THREE.MathUtils.clamp(expected.dot(actual),-1,1)));
  }
  return record.object.quaternion.angleTo(record.baseQuaternion)*180/Math.PI;
}

function setPracticeDragColor(hex) {
  const material = S.selectionHelper?.material;
  if (material?.color) material.color.setHex(hex);
}

function practiceObstacleBoxes(record, interaction, movingObject) {
  const ignored = new Set([...interaction.contactIds,...interaction.requiredMateIds,record.parentId].filter(Boolean));
  const contactPrefixes=interaction.contactPrefixes||[];
  const obstacles=[];
  S.modelRoot.updateMatrixWorld(true);
  const movingBox = new THREE.Box3().setFromObject(movingObject);
  for (const obstacle of S.components) {
    if (obstacle.id===record.id || ignored.has(obstacle.id) || contactPrefixes.some(prefix=>obstacle.id.startsWith(prefix)) || !obstacle.object.visible || !isPracticeComponentPresent(obstacle.id)) continue;
    const box = new THREE.Box3().setFromObject(obstacle.object);
    if (!box.isEmpty()) obstacles.push({id:obstacle.id,box,initiallyOverlapping:movingBox.intersectsBox(box)});
  }
  const parentLinear=movingObject.parent
    ? new THREE.Matrix3().setFromMatrix4(movingObject.parent.matrixWorld)
    : new THREE.Matrix3();
  return {obstacles,movingBox,parentLinear};
}

function movePracticeAlongPath(record, targetPosition) {
  const drag = S.handMove;
  const from = record.object.position.clone();
  const distance = from.distanceTo(targetPosition);
  const obstacles = drag.obstacles;
  const samples = Math.min(48,Math.max(1,Math.ceil(distance/5)));
  const candidate = targetPosition.clone();
  let lastClear = from.clone();
  let blockedBy = null;
  const position=new THREE.Vector3();
  const localDelta=new THREE.Vector3();
  const worldDelta=new THREE.Vector3();
  const movingBox=drag.movingBox.clone();
  for (let sample=1;sample<=samples;sample++) {
    position.copy(from).lerp(candidate,sample/samples);
    localDelta.subVectors(position,from);
    worldDelta.copy(localDelta).applyMatrix3(drag.parentLinear);
    movingBox.copy(drag.movingBox).translate(worldDelta);
    const obstruction = obstacles.find(item=>!item.initiallyOverlapping && movingBox.intersectsBox(item.box));
    if (obstruction) { blockedBy=obstruction.id; break; }
    lastClear.copy(position);
  }
  const committedWorldDelta=worldDelta.copy(lastClear).sub(from).applyMatrix3(drag.parentLinear);
  drag.movingBox.translate(committedWorldDelta);
  record.object.position.copy(lastClear);
  S.modelRoot.updateMatrixWorld(true);
  return {position:lastClear,blockedBy};
}

function getTrainingPartIds(steps = S.trainingSteps) {
  return [...new Set(steps.flatMap(step => step.componentIds))];
}

function getTrainingTargetPosition(record) {
  return S.trainingDirection === 'disassemble' ? getTrainingRemovalPosition(record) : record.basePosition;
}

function getTrainingRemovalPosition(record) {
  const tolerance = ASSEMBLY_TRAINING[S.assemblyId]?.toleranceMm || 2;
  const authored = record.explodedPosition || record.basePosition;
  if (authored.distanceTo(record.basePosition) >= Math.max(10, tolerance * 3)) return authored;
  const direction = record.basePosition.clone();
  if (direction.lengthSq() < 1e-8) {
    const index = Math.max(0, S.components.findIndex(item => item.id === record.id));
    const angle = index * 2.399963229728653;
    direction.set(Math.cos(angle), Math.sin(angle), index % 2 ? .35 : -.35);
  }
  return record.basePosition.clone().add(direction.normalize().multiplyScalar(Math.max(18, tolerance * 5)));
}

function selectActivePracticeComponent(force=false) {
  if (S.assemblyMode!=='practice') return false;
  const id=$('#practiceComponentSelect')?.value;
  if (!id || !isTrainingComponentAllowed(id)) return false;
  if (S.selectedId===id) return true;
  if (S.suppressPracticeAutoSelect && !force) return false;
  const record=S.componentById.get(id);
  if (!record) { setAction('Active Practice part ' + id + ' is not registered in the loaded assembly.'); return false; }
  return selectComponent(id);
}

function practiceRequiredAction(record) {
  const interaction=S.interactionById.get(record?.id);
  if (!interaction) return S.trainingDirection==='disassemble'?'Remove along the guided path':'Insert along the guided path';
  if (S.trainingDirection==='disassemble') {
    if (interaction.motion==='helical-advance') return 'Rotate to disengage, then withdraw';
    if (interaction.behavior==='handle-slide') return record.id==='handle-rod'?'Slide out through the screw':'Pull outward along the handle';
    if (interaction.behavior==='keyed-fit') return 'Slide the key out of its keyway';
    if (interaction.behavior==='gear-mesh') return 'Unmesh, then withdraw';
    if (interaction.behavior==='articulated-fit') return 'Align, then lift clear';
    return 'Pull clear along the guided path';
  }
  if (interaction.motion==='helical-advance') return 'Rotate to thread into place';
  if (interaction.behavior==='handle-slide') return record.id==='handle-rod'?'Slide through the screw':'Slide onto the handle rod';
  if (interaction.behavior==='keyed-fit') return 'Seat the key in its keyway';
  if (interaction.behavior==='gear-mesh') return 'Align and mesh the gear';
  if (interaction.behavior==='bearing-seat') return 'Seat the bearing on its guide';
  if (interaction.behavior==='articulated-fit') return 'Align and seat the joint';
  return 'Insert along the guided path';
}

function updatePracticalLearningSummary() {
  const practicing=S.assemblyMode==='practice';
  const steps=S.trainingSteps;
  const complete=practicing && S.assemblyStepIndex>=steps.length;
  const step=steps[S.assemblyStepIndex]||null;
  const activeId=practicing?$('#practiceComponentSelect')?.value:
    (step?.componentIds.includes(S.selectedId)?S.selectedId:step?.componentIds[0]||S.selectedId);
  const record=activeId?S.componentById.get(activeId):null;
  const total=practicing?getTrainingPartIds(steps).length:0;
  const progress=practicing?S.practicePlaced.size:0;
  const bar=$('#learningProgressBar');
  if (bar) { bar.max=Math.max(1,total); bar.value=Math.min(progress,total); }
  setText('#learningProgressReadout',practicing?progress+' / '+total+' parts':'Start Practice to track progress');
  setText('#learningStepCount',complete?'COMPLETE':step?'STEP '+(S.assemblyStepIndex+1)+' / '+steps.length:'READY');
  setText('#learningCurrentComponent',complete?'Complete':record?.name||'No component selected');
  const practiceInstruction=complete?'Practice complete.':
    practicing&&record?practiceRequiredAction(record):'Select an assembly Practice step to begin.';
  const learningInstruction=step?.instruction||'Select a step to review its operation.';
  setText('#learningMovementInstruction',practicing&&record?`Pinch ${record.name}, ${practiceInstruction.toLowerCase()}, then release.`:learningInstruction);
  setText('#assemblyStepInstruction',learningInstruction);
  setText('#assemblyComponentFunction',record?.description||'Function details are unavailable for this occurrence.');
  setText('#assemblyStepWhy',step?.why||'This is the current operation in the authored assembly sequence.');
  setText('#assemblyCurrentComponent',complete?'Complete':record?.name||'No component selected');
  setText('#assemblyPracticeDirection',`${S.trainingDirection==='disassemble'?'DISASSEMBLY':'ASSEMBLY'} PRACTICE`);
  setText('#assemblyPracticeAction',complete?'Sequence complete':practiceInstruction);
  $('#assemblyLearnDetails').hidden=practicing;
  $('#assemblyPracticeDetails').hidden=!practicing;
}

function updateAssemblyLearning() {
  const panel = $('#assemblyLearning');
  if (!panel) return;
  panel.dataset.mode=S.assemblyMode;
  const plan = ASSEMBLY_TRAINING[S.assemblyId];
  panel.hidden = !plan || !S.trainingSteps.length;
  if (panel.hidden) { updatePracticalLearningSummary(); return; }
  const steps = S.trainingSteps;
  const complete = S.assemblyStepIndex >= steps.length;
  if (!complete) S.assemblyStepIndex = Math.max(0, Math.min(S.assemblyStepIndex, steps.length - 1));
  const step = steps[S.assemblyStepIndex] || null;
  const records = S.componentById;
  const total = S.assemblyMode === 'practice' ? getTrainingPartIds(steps).length : 0;
  const progress = S.assemblyMode === 'practice' ? S.practicePlaced.size : 0;
  $('#assemblyProgressBar').max = Math.max(1, total);
  $('#assemblyProgressBar').value = Math.min(progress, total);
  setText('#assemblyProgressReadout', S.assemblyMode === 'practice' ? progress+' / '+total+' parts complete' : steps.length+' ordered steps');

  if (step) {
    setText('#assemblyStepCount', 'STEP '+(S.assemblyStepIndex+1)+' / '+steps.length);
    setText('#assemblyStepTitle', step.title);
  } else {
    setText('#assemblyStepCount', 'COMPLETE');
    setText('#assemblyStepTitle', (S.trainingDirection === 'assemble' ? 'Assembly' : 'Disassembly')+' complete');
  }

  $('#learnModeBtn').setAttribute('aria-pressed', String(S.assemblyMode === 'learn'));
  $('#practiceModeBtn').setAttribute('aria-pressed', String(S.assemblyMode === 'practice'));
  $('#trainingAssembleBtn').setAttribute('aria-pressed', String(S.trainingDirection === 'assemble'));
  $('#trainingDisassembleBtn').setAttribute('aria-pressed', String(S.trainingDirection === 'disassemble'));
  $$('.tree-part').forEach(button => {
    const locked = S.assemblyMode === 'practice' && !isTrainingComponentAllowed(button.dataset.componentId);
    button.disabled = locked;
    button.classList.toggle('training-locked', locked);
    if (locked) button.title = trainingSelectionBlockMessage(button.dataset.componentId);
    else button.removeAttribute('title');
  });
  $('#learnStepActions').hidden = S.assemblyMode === 'practice';
  $('#practicePlacement').hidden = true;
  $('#previousAssemblyStep').disabled = S.assemblyStepIndex <= 0;
  $('#nextAssemblyStep').disabled = S.assemblyStepIndex >= steps.length - 1;

  const select = $('#practiceComponentSelect');
  const previousId = select.value;
  select.replaceChildren();
  if (step && S.assemblyMode === 'practice') {
    const validIds = step.componentIds.filter(id => isTrainingComponentAllowed(id));
    for (const id of validIds) {
      const record = records.get(id); if (!record) continue;
      const option = document.createElement('option'); option.value = id; option.textContent = record.name;
      select.appendChild(option);
    }
    select.value = validIds.includes(previousId) ? previousId : (validIds[0] || '');
    select.disabled = validIds.length === 0;
    selectActivePracticeComponent();
  } else {
    select.disabled = true;
    const option = document.createElement('option'); option.textContent = 'Practice mode shows the active part'; option.value = '';
    select.appendChild(option);
  }
  updatePracticalLearningSummary();
  updateMetrics();
}
function prepareTrainingStart() {
  releaseComponent({announce:false,validatePractice:false});
  stopMechanismRun();
  if (S.modelBasePosition) S.modelRoot.position.copy(S.modelBasePosition);
  if (S.modelBaseQuaternion) S.modelRoot.quaternion.copy(S.modelBaseQuaternion);
  if (S.modelBaseScale) S.modelRoot.scale.copy(S.modelBaseScale);
  restoreComponentTransforms(); restoreComponentVisibility();
  S.separated.clear(); S.exploded = false; S.handMove = null;
}

function beginAssemblyPractice() {
  const plan = ASSEMBLY_TRAINING[S.assemblyId];
  if (!plan) return;
  if (!S.practiceCameraState) S.practiceCameraState=captureCameraView();
  prepareTrainingStart();
  S.assemblyMode = 'practice'; S.assemblyStepIndex = 0; S.practicePlaced.clear();
  S.trainingSteps = buildTrainingSteps('practice', S.trainingDirection);
  if (S.trainingDirection === 'assemble') {
    const anchors = new Set(plan.anchors || []);
    for (const record of S.components) {
      if (anchors.has(record.id)) continue;
      record.object.position.copy(getTrainingRemovalPosition(record));
      S.separated.add(record.id);
    }
  }
  S.modelRoot.updateMatrixWorld(true); frameTrainingEnvelope(); updateMetrics(); updateModelControls();
  const firstId = S.trainingSteps[0]?.componentIds[0];
  if (firstId) selectComponent(firstId);
  setText('#assemblyLearningFeedback','');
}

function setAssemblyLearnMode() {
  if (S.assemblyMode === 'practice') {
    prepareTrainingStart();
    restoreCameraView(S.practiceCameraState);
    S.practiceCameraState=null;
  }
  S.assemblyMode = 'learn'; S.practicePlaced.clear(); S.assemblyStepIndex = 0;
  S.trainingSteps = buildTrainingSteps('learn', S.trainingDirection);
  frameTrainingEnvelope();
  updateModelControls();
  setText('#assemblyLearningFeedback', 'Select a part to see its next guided movement.');
}

function setTrainingDirection(direction) {
  if (!ASSEMBLY_TRAINING[S.assemblyId] || !['assemble','disassemble'].includes(direction) || direction === S.trainingDirection) return;
  S.trainingDirection = direction; S.assemblyStepIndex = 0; S.practicePlaced.clear();
  if (S.assemblyMode === 'practice') beginAssemblyPractice();
  else {
    S.trainingSteps = buildTrainingSteps('learn', direction);
    frameTrainingEnvelope();
    updateAssemblyLearning();
    setText('#assemblyLearningFeedback', `${direction === 'assemble' ? 'Assembly' : 'Disassembly'} steps are ready. Practice the active part in order.`);
  }
}

function checkPracticePlacement(componentId=null) {
  const id = componentId || $('#practiceComponentSelect')?.value;
  const record = S.componentById.get(id);
  if (!record || S.assemblyMode !== 'practice' || !isTrainingComponentAllowed(id)) return reportTrainingSelectionBlock(id || 'component');
  const step = S.trainingSteps[S.assemblyStepIndex];
  if (!step) { setAction('No active assembly step is available.'); return false; }
  const missingDependencies = (step.requiresPresent || []).filter(requiredId => !isPracticeComponentPresent(requiredId));
  if (missingDependencies.length) {
    const names = missingDependencies.map(requiredId => S.componentById.get(requiredId)?.name || requiredId).join(', ');
    const message=S.trainingDirection==='disassemble'
      ? `${names} must remain installed. Restart Practice to restore the sequence.`
      : `${names} must be assembled first.`;
    setText('#assemblyLearningFeedback',message);
    setAction(`${S.trainingDirection==='disassemble'?'Removal':'Assembly dependency'} blocked: ${message}`);
    return false;
  }
  const interaction=interactionForPractice(record,step);
  const mateBlock=practiceMateBlock(record,interaction);
  if (mateBlock) { setText('#assemblyLearningFeedback',mateBlock); setAction(`Operation blocked: ${mateBlock}`); return false; }
  const targetPosition = getTrainingTargetPosition(record);
  const positionError = record.object.position.distanceTo(targetPosition);
  const angleError = practiceOrientationError(record,interaction);
  const tolerance = ASSEMBLY_TRAINING[S.assemblyId]?.toleranceMm || 2;
  if (positionError > tolerance || angleError > 5) {
    const message=`${record.name}: ${positionError.toFixed(1)} mm from target; limit ${tolerance} mm. Continue the guided movement and release at the end.`;
    setText('#assemblyLearningFeedback',message); setAction(message);
    return false;
  }
  record.object.position.copy(targetPosition);
  record.object.quaternion.copy(record.baseQuaternion);
  S.practicePlaced.add(id);
  if (S.trainingDirection === 'disassemble') S.separated.add(id);
  else S.separated.delete(id);
  S.modelRoot.updateMatrixWorld(true); S.selectionHelper?.update(); updateMetrics();
  const stepComplete = isTrainingStepComplete(step,S.practicePlaced);
  if (stepComplete) S.assemblyStepIndex++;
  const exerciseComplete = S.assemblyStepIndex >= S.trainingSteps.length;
  if (stepComplete && S.handMove && !isTrainingComponentAllowed(S.handMove.recordId)) releaseComponent({announce:false,validatePractice:false});
  const remaining=step.componentIds.filter(component=>!S.practicePlaced.has(component)).length;
  const message=exerciseComplete
    ? `${S.trainingDirection==='assemble'?'Assembly':'Disassembly'} Practice complete.`
    : stepComplete
      ? `${record.name} complete. Next component unlocked.`
      : `${record.name} complete. ${remaining} part${remaining===1?'':'s'} left in this step.`;
  setText('#assemblyLearningFeedback',message); setAction(message);
  updateAssemblyLearning();
  if (stepComplete && !exerciseComplete) selectActivePracticeComponent(true);
  return true;
}

function operateAssemblyMotion(delta) {
  if (!S.motionController || S.exploded || S.assemblyMode === 'practice') return false;
  S.motionController.advance(delta);
  S.modelRoot?.updateMatrixWorld(true); S.selectionHelper?.update();
  updateMechanismControls();
  setAction(`${S.motionController.label}: ${Number(S.motionController.value.toFixed(2))} ${S.motionController.unit}`);
}

function operateScrewJack(turns) {
  const controller = S.mechanismController;
  if (!controller || S.exploded || S.assemblyMode === 'practice') return false;
  const state = controller.turn(turns);
  S.modelRoot?.updateMatrixWorld(true); S.selectionHelper?.update();
  updateModelControls(); updateMetrics();
  setAction(`Power screw ${state.travelMm >= controller.maxTravelMm ? 'at maximum travel' : state.travelMm <= 0 ? 'at lower stop' : 'advanced'} · ${state.revolutions.toFixed(0)} turns · ${state.travelMm.toFixed(0)} mm`);
}

async function loadBrowserModel(file, extension, {recordId = null} = {}) {
  const url = URL.createObjectURL(file);
  try {
    if (extension === 'stl') {
      const geometry = await new STLLoader().loadAsync(url); geometry.computeVertexNormals();
      loadDirectModel(new THREE.Mesh(geometry, materialFor()), file.name, 'STL', recordId); return;
    }
    if (extension === 'obj') {
      const object = new OBJLoader().parse(await file.text());
      if (!object.children.length) throw new Error('No geometry was found in the OBJ file.');
      loadDirectModel(object, file.name, 'OBJ', recordId); return;
    }
    if (extension === 'gltf') {
      const source = await file.text();
      const doc = JSON.parse(source);
      if ((doc.buffers || []).some(buffer => buffer.uri && !buffer.uri.startsWith('data:'))) throw new Error('This GLTF references separate files. Upload a self-contained GLB instead.');
      if ((doc.images || []).some(image => image.uri && !image.uri.startsWith('data:'))) throw new Error('This GLTF references a separate texture. Upload a self-contained GLB instead.');
      const parsed = await new GLTFLoader().parseAsync(source, '');
      loadDirectModel(parsed.scene, file.name, 'GLTF', recordId); return;
    }
    if (extension === 'glb') {
      const parsed = await new GLTFLoader().parseAsync(await file.arrayBuffer(), '');
      loadDirectModel(parsed.scene, file.name, 'GLB', recordId); return;
    }
    throw new Error(`Unsupported browser model format: .${extension}`);
  } finally { URL.revokeObjectURL(url); }
}

async function postModel(endpoint, file, failureLabel = 'CAD conversion') {
  const body = new FormData(); body.append('file', file, file.name);
  let response;
  try { response = await fetch(`${CAD_API}${endpoint}`, {method: 'POST', body}); }
  catch { throw new Error('The local CAD bridge is unreachable. Start START_CAD_BRIDGE.bat and retry.'); }
  let data;
  try { data = await response.json(); } catch { throw new Error(`The CAD bridge returned an unreadable response (HTTP ${response.status}).`); }
  if (!response.ok || !data.ok) throw new Error(data.detail || data.error || `${failureLabel} failed (HTTP ${response.status}).`);
  return data;
}

const PRT_UPLOAD_SUCCESS_MESSAGE = 'PRT file uploaded successfully. 3D translation is not available yet.';

async function postNativeNxJob(file) {
  const dependencyFiles = S.nxDependencyFiles.filter(dependency => {
    const relative = dependency.webkitRelativePath || dependency.name;
    return !(relative.toLowerCase() === file.name.toLowerCase() && dependency.size === file.size);
  });
  const totalSize = file.size + dependencyFiles.reduce((sum, dependency) => sum + dependency.size, 0);
  if (totalSize > MAX_UPLOAD_BYTES) throw new Error('The PRT and its reference files exceed the 250 MB combined upload limit. Choose a smaller reference folder.');

  const body = new FormData();
  body.append('file', file, file.name);
  for (const dependency of dependencyFiles) {
    body.append('dependencies', dependency, dependency.webkitRelativePath || dependency.name);
  }
  setText('#workspaceMessage', dependencyFiles.length
    ? `Checking native PRT reader availability for ${file.name} and ${dependencyFiles.length} reference file${dependencyFiles.length === 1 ? '' : 's'}…`
    : `Checking native PRT reader availability for ${file.name}…`);
  setAction(`Checking native PRT reader · ${file.name}`);
  console.info('[BREAK2LEARN] Sending native PRT reader request', {endpoint: `${CAD_API}/api/import-nx/jobs`, filename: file.name, bytes: file.size, dependencies: dependencyFiles.length});
  let response;
  try { response = await fetch(`${CAD_API}/api/import-nx/jobs`, {method: 'POST', body}); }
  catch { throw new Error('The local CAD bridge is unreachable. Start START_CAD_BRIDGE.bat and retry.'); }
  let data;
  try { data = await response.json(); } catch { throw new Error(`The CAD bridge returned an unreadable response (HTTP ${response.status}).`); }
  if (!response.ok || !data.ok || !data.job?.id) throw new Error(data.detail || data.error || `NX import could not be queued (HTTP ${response.status}).`);
  console.info('[BREAK2LEARN] Native PRT import job accepted', {httpStatus: response.status, jobId: data.job.id, status: data.job.status, filename: file.name});

  const deadline = Date.now() + 32 * 60 * 1000;
  while (Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 1500));
    let statusResponse;
    try { statusResponse = await fetch(`${CAD_API}/api/import-nx/jobs/${encodeURIComponent(data.job.id)}`); }
    catch { throw new Error('The CAD bridge stopped responding while NX was translating the file. Check the bridge log before retrying.'); }
    let statusData;
    try { statusData = await statusResponse.json(); } catch { throw new Error(`The CAD bridge returned an unreadable job status (HTTP ${statusResponse.status}).`); }
    if (!statusResponse.ok || !statusData.ok) throw new Error(statusData.detail || `Could not read NX import job status (HTTP ${statusResponse.status}).`);
    const job = statusData.job;
    if (job.status === 'completed' && statusData.result?.ok) return statusData.result;
    if (job.status === 'failed' || job.status === 'interrupted') {
      const message = job.error || `NX import ${job.status}.`;
      console.error('[BREAK2LEARN] Native PRT import job failed', {jobId: job.id, status: job.status, error: message});
      throw new Error(`NX import job ${job.id} ${job.status}: ${message}`);
    }
    if (!['queued', 'running'].includes(job.status)) throw new Error(`The CAD bridge returned an unknown NX import state: ${job.status || 'missing status'}.`);
    const step = job.status === 'queued' ? 'Waiting for the NX translator…' : 'NX is opening the file and exporting its component geometry…';
    setText('#workspaceMessage', step);
    setAction(job.status === 'queued' ? 'NX import queued' : 'NX translation running');
  }
  throw new Error('NX translation is still running after 32 minutes. Check the bridge log and job status before submitting it again.');
}

function modelExtension(filename) { return filename.split('.').pop().toLowerCase(); }

function storageErrorMessage(error) {
  if (error?.name === 'QuotaExceededError') return 'Browser storage is full. Delete an older model or free local storage, then upload again.';
  if (error?.name === 'DataCloneError') return 'This browser could not store the model data. Try a smaller GLB or free local storage.';
  return error?.message || 'The model could not be saved in this browser.';
}

async function saveUploadedModel(file, extension, {conversionData = null, manifest = null, sceneBlob = null} = {}) {
  const id = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const backendModelId = conversionData?.id || null;
  const record = {
    id,
    originalFilename: file.name,
    extension,
    format: extension.toUpperCase(),
    mimeType: file.type || 'application/octet-stream',
    uploadedAt: new Date().toISOString(),
    fileSize: file.size,
    originalBlob: file.slice(0, file.size, file.type || 'application/octet-stream'),
    conversionType: extension === 'prt' ? 'nx' : ['step', 'stp'].includes(extension) ? 'step' : 'direct',
    backendModelId,
    conversionData: ['step', 'stp'].includes(extension) ? conversionData : null,
    manifest,
    sceneBlob: sceneBlob || null,
    assemblyMetadata: {
      modelType: manifest?.model_type || conversionData?.model_type || 'uploaded model',
      componentCount: S.components.length,
      componentNames: S.components.map(component => component.name)
    }
  };
  await libraryReady;
  await modelStore.put(record);
  S.currentRecordId = id; S.currentBackendModelId = backendModelId;
  setText('#libraryStatus', `Saved ${file.name} in this browser's local model library.`);
  await renderModelLibrary();
  return record;
}

function readableSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return 'Unknown size';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function createLibraryButton(label, className, handler) {
  const button = document.createElement('button'); button.type = 'button'; button.textContent = label;
  if (className) button.className = className;
  button.addEventListener('click', handler); return button;
}

async function renderModelLibrary() {
  const container = $('#modelLibrary');
  const records = await modelStore.list();
  container.replaceChildren();
  if (!records.length) {
    const empty = document.createElement('div'); empty.className = 'library-empty';
    empty.textContent = 'No saved models yet. Uploaded models will appear here.'; container.appendChild(empty);
    setText('#libraryStatus', 'Local storage ready · no uploaded models'); return;
  }
  setText('#libraryStatus', `${records.length} model${records.length === 1 ? '' : 's'} stored in this browser`);
  for (const record of records) {
    const row = document.createElement('div'); row.className = 'library-row';
    const summary = document.createElement('div'); summary.className = 'library-summary';
    const filename = document.createElement('div'); filename.className = 'library-model-name'; filename.textContent = record.originalFilename;
    const date = new Date(record.uploadedAt);
    const metadata = document.createElement('div'); metadata.className = 'library-model-meta';
    metadata.textContent = `${record.format} · ${readableSize(record.fileSize)} · ${Number.isNaN(date.getTime()) ? 'upload date unavailable' : date.toLocaleString()} · ${record.assemblyMetadata?.componentCount ?? 0} selectable component${record.assemblyMetadata?.componentCount === 1 ? '' : 's'}`;
    summary.append(filename, metadata);
    const loadButton = createLibraryButton(record.id === S.currentRecordId ? 'Loaded' : 'Load', 'load-model', () => loadStoredModel(record.id));
    loadButton.disabled = record.id === S.currentRecordId;
    const deleteButton = createLibraryButton('Delete', 'delete-model', () => deleteStoredModel(record.id));
    row.append(summary, loadButton, deleteButton); container.appendChild(row);
  }
}

async function loadStoredModel(id) {
  try {
    const record = await modelStore.get(id);
    if (!record) throw new Error('This saved model is no longer in the local library. Refresh the library.');
    setText('#libraryStatus', `Loading ${record.originalFilename}…`); clearError();
    if (record.conversionType === 'step') {
      if (!record.conversionData) throw new Error('The saved STEP conversion data is missing. Delete this entry and upload the file again.');
      loadStepResponse(record.conversionData, record.originalFilename, {recordId: record.id});
    } else if (record.conversionType === 'nx') {
      await loadNxBlob(record.manifest, record.sceneBlob, record.originalFilename, record.id);
    } else {
      const file = new File([record.originalBlob], record.originalFilename, {type: record.mimeType || 'application/octet-stream'});
      await loadBrowserModel(file, record.extension || modelExtension(record.originalFilename), {recordId: record.id});
    }
    S.currentBackendModelId = record.backendModelId || null;
    setAction(`Loaded ${record.originalFilename} from My Models`);
    await renderModelLibrary();
  } catch (error) {
    console.error('Saved model load failed:', error);
    setText('#libraryStatus', `Could not load saved model: ${storageErrorMessage(error)}`);
    showError(storageErrorMessage(error));
  }
}

async function deleteBackendModel(modelId) {
  let response;
  try { response = await fetch(`${CAD_API}/api/models/${encodeURIComponent(modelId)}`, {method: 'DELETE'}); }
  catch { throw new Error('The local CAD bridge is offline. Start it before deleting the converted server copy.'); }
  if (response.status === 404) return;
  let data = {};
  try { data = await response.json(); } catch {}
  if (!response.ok || !data.ok) throw new Error(data.detail || 'The converted server copy could not be deleted.');
}

async function syncPendingBackendDeletes() {
  const pending = await modelStore.listPendingBackendDeletes();
  for (const item of pending) {
    try {
      await deleteBackendModel(item.id);
      await modelStore.clearPendingBackendDelete(item.id);
    } catch (error) {
      console.info('Converted model cleanup will retry when the local bridge is available:', error);
      break;
    }
  }
  return modelStore.listPendingBackendDeletes();
}

async function deleteStoredModel(id) {
  try {
    const record = await modelStore.get(id);
    if (!record) { await renderModelLibrary(); return; }
    let cleanupQueued = false;
    let cleanupQueueUnavailable = false;
    if (record.backendModelId) {
      try { await deleteBackendModel(record.backendModelId); }
      catch (error) {
        cleanupQueued = true;
        try { await modelStore.queueBackendDelete(record.backendModelId); }
        catch (queueError) {
          cleanupQueueUnavailable = true;
          console.error('Could not queue local bridge cleanup:', queueError);
        }
        console.info('The browser copy will be deleted; converted-file cleanup is pending:', error);
      }
    }
    await modelStore.delete(id);
    if (S.currentRecordId === id) clearModel();
    await renderModelLibrary();
    if (cleanupQueueUnavailable) setText('#libraryStatus', `Deleted ${record.originalFilename} from this browser. The bridge copy could not be reached and cleanup could not be queued.`);
    else if (cleanupQueued) setText('#libraryStatus', `Deleted ${record.originalFilename} from this browser. The bridge copy is queued for cleanup when the local bridge is available.`);
    else setText('#libraryStatus', `Deleted ${record.originalFilename} from local storage.`);
  } catch (error) {
    console.error('Saved model deletion failed:', error);
    setText('#libraryStatus', `Could not delete saved model: ${storageErrorMessage(error)}`);
  }
}

function setupModelLibrary() {
  libraryReady.then(async () => {
    const pendingDeletes = await syncPendingBackendDeletes();
    setText('#libraryStatus', 'Local IndexedDB storage ready');
    await renderModelLibrary();
    if (pendingDeletes.length) {
      setText('#libraryStatus', `${pendingDeletes.length} converted bridge file${pendingDeletes.length === 1 ? '' : 's'} queued for cleanup. Start the local bridge to retry.`);
    }
  }).catch(error => {
    console.error('IndexedDB model library unavailable:', error);
    setText('#libraryStatus', storageErrorMessage(error));
    $('#modelLibrary').innerHTML = '<div class="library-empty">Local model storage is unavailable in this browser.</div>';
  });
  $('#refreshLibraryBtn').addEventListener('click', async () => {
    try { await libraryReady; await renderModelLibrary(); }
    catch (error) { setText('#libraryStatus', storageErrorMessage(error)); }
  });
}

async function importModel(file) {
  const input = $('#modelFile');
  if (file.size > MAX_UPLOAD_BYTES) {
    const message = `${file.name} is ${readableSize(file.size)}. The upload limit is 250 MB.`;
    setText('#workspaceMessage', `Import blocked: ${message}`); setAction('Model import blocked'); showError(message); input.value = ''; return;
  }
  const extension = file.name.split('.').pop().toLowerCase();
  input.disabled = true;
  setText('#workspaceMessage', `Loading ${file.name}…`); clearError();
  try {
    let conversionData = null, manifest = null, sceneBlob = null;
    if (['glb', 'gltf', 'obj', 'stl'].includes(extension)) {
      await loadBrowserModel(file, extension);
    } else if (['step', 'stp'].includes(extension)) {
      setAction('Sending STEP file to the local bridge');
      conversionData = await postModel('/api/import-cad', file);
      loadStepResponse(conversionData, file.name);
    } else if (extension === 'prt') {
      setAction(`Uploading original PRT file · ${file.name}`);
      const upload = await postModel('/api/upload-prt', file, 'PRT upload');
      const message = upload.message || PRT_UPLOAD_SUCCESS_MESSAGE;
      setText('#workspaceMessage', message);
      setAction(`PRT uploaded; translation unavailable · ${file.name}`);
      console.info('[BREAK2LEARN] Original PRT file stored without translation', {
        uploadId: upload.id, filename: upload.filename || file.name, bytes: upload.bytes ?? file.size
      });
      return;
    } else {
      throw new Error('Supported formats are GLB, GLTF, OBJ, STL, STEP, STP, and native NX PRT.');
    }
    try {
      await saveUploadedModel(file, extension, {conversionData, manifest, sceneBlob});
      setAction(`Model ready and saved locally · ${file.name}`);
    } catch (storageError) {
      console.error('Model loaded but could not be saved to IndexedDB:', storageError);
      const message = storageErrorMessage(storageError);
      setText('#libraryStatus', `Model loaded but not saved: ${message}`);
      showError(message); setAction('Model loaded, but local storage failed');
    }
  } catch (error) {
    console.error('Model import failed:', error);
    const message = error?.message || 'The model could not be loaded.';
    showError(message);
    setText('#workspaceMessage', extension === 'prt'
      ? 'PRT upload failed. See the viewer error for details and retry.'
      : 'The model was not loaded. See the viewer error for details and retry.');
    setAction(extension === 'prt' ? 'PRT upload failed' : 'Model import failed');
  } finally { input.disabled = false; input.value = ''; }
}

async function checkBridge() {
  try {
    const response = await fetch(`${CAD_API}/api/health`, {signal: AbortSignal.timeout(3000)});
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error('unhealthy');
    const stepStatus = data.step_available ? ' · STEP reader available' : '';
    const prtStatus = data.prt_available ? 'native PRT reader available' : 'native PRT reader unavailable';
    setText('#bridgeStatus', `Local bridge ready${stepStatus} · ${prtStatus}`);
  } catch { setText('#bridgeStatus', 'Local bridge not running · GLB, GLTF, OBJ, and STL can load directly'); }
}

function handPointOnPlane(nx, ny, plane, object) {
  const ray = new THREE.Raycaster(); ray.setFromCamera(handPointToNdc({x:nx, y:ny}), camera);
  const worldPoint = new THREE.Vector3();
  if (!ray.ray.intersectPlane(plane, worldPoint)) return null;
  object.parent?.updateWorldMatrix(true, false);
  return object.parent ? object.parent.worldToLocal(worldPoint) : worldPoint;
}

function selectAt(position) {
  S.lastPinchSelectionFailure='';
  let trace=S.selectionTrace;
  if(!trace||trace.handlerEntered) trace=beginPinchSelectionTrace(position);
  trace.handlerEntered=true; trace.stage='SELECTION_HANDLER_ENTERED'; trace.reason='Waiting for screen conversion and raycast';
  trace.initialFingertip=position&&Number.isFinite(position.x)&&Number.isFinite(position.y)?{videoX:position.x,videoY:position.y}:null;
  updateInteractionDebug();
  if (!S.modelRoot) { S.lastRaycastHit = false; S.lastRaycastComponentId=null; updateInteractionDebug(); return failPinchSelection('No component under pointer: load a model before pinching to select.'); }
  if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.y)) return failPinchSelection('Pinch selection failed: index-tip screen coordinates are invalid.');
  const initialCursorNdc=handPointToNdc(position);
  trace.pointer={videoX:position.x,videoY:position.y,...(S.lastHandViewport||{}),ndcX:initialCursorNdc?.x??null,ndcY:initialCursorNdc?.y??null};
  const {hits, record,hitDetails} = raycastModelAt(initialCursorNdc,{captureDetails:true});
  tracePinchInteraction('RAYCAST_RESULT',{hits:hits.length,recordId:record?.id||null,ndc:trace.pointer&&{x:trace.pointer.ndcX,y:trace.pointer.ndcY}});
  trace.raycastHits=hitDetails;
  trace.resolvedOccurrenceId=record?.id||null;
  trace.raycastResult=record?'registered occurrence resolved':hits.length?'geometry hit without registered occurrence':'no geometry hit';
  trace.stage=record?'RAYCAST_OCCURRENCE_RESOLVED':hits.length?'RAYCAST_UNRESOLVED':'RAYCAST_MISS';
  trace.reason=record?'Occurrence resolved; checking Practice eligibility':'No registered occurrence resolved from the raycast hits';
  if (!hits.length || !record) {
    releaseComponent({announce: false});
    clearComponentSelection();
    return failPinchSelection(hits.length ? 'No registered component occurrence under pointer: the ray hit non-component geometry.' : 'No component under pointer: move the fingertip cursor onto a visible part.');
  }
  const decision=trainingSelectionDecision(record.id);
  trace.selectionDecision={allowed:decision.allowed,reason:decision.reason|| (decision.allowed?'eligible':'rejected'),expectedIds:decision.expectedIds||[],blockingIds:decision.blockingIds||[]};
  if (!selectComponent(record.id)) {
    const reason=S.assemblyMode==='practice'?trainingSelectionBlockMessage(record.id):'This component could not be selected.';
    trace.stage='PRACTICE_ELIGIBILITY_REJECTED'; trace.reason=reason;
    releaseComponent({announce:false}); clearComponentSelection(); return failPinchSelection(reason);
  }
  trace.selectionAccepted=true; trace.selectedOccurrenceId=record.id; trace.stage='SELECTION_ACCEPTED'; trace.reason=`Selected registered occurrence ${record.id}`;
  const dragObject = record.isWholeModel ? S.modelRoot : record.object;
  let practicePath=null, practiceViewportPath=null, practiceInteraction=null, obstacles=[], movingBox=null, parentLinear=new THREE.Matrix3();
  if (S.assemblyMode==='practice' && ASSEMBLY_TRAINING[S.assemblyId] && !record.isWholeModel) {
    const step=S.trainingSteps[S.assemblyStepIndex];
    practiceInteraction=interactionForPractice(record,step);
    const mateBlock=practiceMateBlock(record,practiceInteraction);
    if (mateBlock) { setText('#assemblyLearningFeedback',mateBlock); return failPinchSelection(`Grab blocked: ${mateBlock}`); }
    const missing=(step?.requiresPresent||[]).filter(id=>!isPracticeComponentPresent(id));
    if (missing.length) {
      const names=missing.map(id=>S.componentById.get(id)?.name||id).join(', ');
      const message=`Keep ${names} installed for this operation.`;
      setText('#assemblyLearningFeedback',message); return failPinchSelection(`Grab blocked: ${message}`);
    }
    if (!practiceInteraction) return failPinchSelection(`Grab blocked: no mechanical guide is defined for ${record.name}`);
  }
  dragObject.updateWorldMatrix(true, false);
  const worldPosition = dragObject.getWorldPosition(new THREE.Vector3());
  const normal = new THREE.Vector3(0,0,1).applyQuaternion(camera.quaternion).normalize();
  const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, worldPosition);
  const initialPoint = handPointOnPlane(position.x, position.y, plane, dragObject);
  if (!initialPoint) { releaseComponent({announce: false}); return failPinchSelection(`Selected ${record.name}; drag could not start at this view angle`); }
  const initialPosition=dragObject.position.clone();
  if (practiceInteraction) {
    const target=getTrainingTargetPosition(record);
    practicePath=buildPracticeInteractionPath(record,initialPosition,target,practiceInteraction);
    practiceViewportPath=buildPracticeViewportPath(record,practicePath,initialCursorNdc);
    const collision=practiceObstacleBoxes(record,practiceInteraction,dragObject);
    obstacles=collision.obstacles; movingBox=collision.movingBox; parentLinear=collision.parentLinear;
  }
  S.handMove = {object:dragObject, recordId:record.id, plane, grabOffset:dragObject.position.clone().sub(initialPoint),
    initialPoint:initialPoint.clone(), initialPosition, initialCursorNdc:initialCursorNdc?.clone(), smoothedPosition:initialPosition.clone(),
    practicePath,practiceViewportPath,practiceInteraction,obstacles,movingBox,parentLinear,blockedBy:null,
    activatedAt:performance.now(),firstMovementLogged:false};
  controls.enabled = false;
  S.lastPinchSelectionFailure='';
  setText('#dragStatus', 'ACTIVE');
  trace.stage='GRAB_STARTED'; trace.reason=`Grab started for occurrence ${record.id}`; trace.dragOccurrenceId=record.id;
  tracePinchInteraction('DRAG_STATE_ACTIVATED',{recordId:record.id,practice:Boolean(practicePath),guidedPath:Boolean(practiceViewportPath)});
  updateInteractionDebug();
  setAction(`Grabbing ${record.name} · drag active`);
  return true;
}

function failPinchSelection(message) {
  S.lastPinchSelectionFailure=String(message||'Pinch did not select a component.');
  if(S.selectionTrace) {
    S.selectionTrace.stage=S.selectionTrace.selectionAccepted?'GRAB_START_FAILED':'SELECTION_REJECTED';
    S.selectionTrace.reason=S.lastPinchSelectionFailure;
    S.selectionTrace.selectedOccurrenceId=S.selectedId||null;
  }
  tracePinchInteraction('SELECTION_OR_GRAB_FAILURE',{reason:S.lastPinchSelectionFailure,stage:S.selectionTrace?.stage||'unknown'});
  setAction(S.lastPinchSelectionFailure);
  updateInteractionDebug();
  return false;
}

function moveByHand(delta) {
  if (!S.modelRoot) { setAction('Drag not applied: load an assembly or model first'); return false; }
  if (!S.handMove || !S.selectedId) {
    const reason=S.lastPinchSelectionFailure||'No active pinch grab is available; pinch the current component first.';
    setAction(`Drag not applied: ${reason}`); return false;
  }
  if (!Number.isFinite(delta.x) || !Number.isFinite(delta.y)) { setAction('Drag not applied: hand position is invalid'); return false; }
  const record = S.componentById.get(S.handMove.recordId || S.selectedId);
  if (!record) { setAction('Drag stopped: selected component is no longer available'); return false; }
  if (!isTrainingComponentAllowed(record.id)) return reportTrainingSelectionBlock(record.id);
  const dragObject = S.handMove.object || record.object;
  const cursorNdc=handPointToNdc(delta);
  const point = handPointOnPlane(delta.x, delta.y, S.handMove.plane, dragObject);
  if (point || (S.handMove.practicePath && cursorNdc)) {
    if (S.handMove.practicePath) {
      const cursorDelta=cursorNdc&&S.handMove.initialCursorNdc
        ? {x:cursorNdc.x-S.handMove.initialCursorNdc.x,y:cursorNdc.y-S.handMove.initialCursorNdc.y}
        : null;
      const screenProjection=cursorDelta&&S.handMove.practiceViewportPath
        ? projectViewportDeltaToPath(cursorDelta,S.handMove.practiceViewportPath,practiceDragTravelSpan(S.handMove.initialCursorNdc,S.handMove.practiceViewportPath))
        : null;
      let guided;
      if (screenProjection) {
        const segment=S.handMove.practicePath.segments[screenProjection.segmentIndex];
        if (!segment) { setAction(`Drag guide unavailable for ${record.name}`); return false; }
        guided=new THREE.Vector3(...segment.from).lerp(new THREE.Vector3(...segment.to),screenProjection.t);
      } else {
        if (!point) { setAction(`Drag not applied: screen mapping and drag-plane projection are unavailable for ${record.name}`); return false; }
        const pointerDelta=point.clone().sub(S.handMove.initialPoint).multiplyScalar(unrestrictedDragGain());
        const fallback=projectPointToPath(S.handMove.initialPosition.clone().add(pointerDelta).toArray(),S.handMove.practicePath.segments);
        if (!fallback) { setAction(`Drag guide unavailable for ${record.name}`); return false; }
        guided=new THREE.Vector3(...fallback.position);
      }
      const smoothing=isPresentationAssembly()?Math.min(S.gestureSettings.dragSmoothing,.35):S.gestureSettings.dragSmoothing;
      S.handMove.smoothedPosition.lerp(guided,1-smoothing);
      const beforeMovement=record.object.position.clone();
      const moved=movePracticeAlongPath(record,S.handMove.smoothedPosition);
      traceFirstComponentMovement(record,beforeMovement,moved.blockedBy);
      S.handMove.smoothedPosition.copy(moved.position);
      S.handMove.blockedBy=moved.blockedBy;
      const interaction=S.handMove.practiceInteraction;
      if (interaction.motion==='helical-advance' && interaction.pitchMm>0) {
        const engagementStart=S.handMove.practicePath.segments.find(item=>item.kind==='engagement')?.from;
        const axis=practiceAxisInAssembly(record,interaction);
        const signedTravel=engagementStart ? record.object.position.clone().sub(new THREE.Vector3(...engagementStart)).dot(axis) : 0;
        const threadMotion=threadMotionForTravel(signedTravel,interaction.pitchMm,interaction.threadHand);
        record.object.quaternion.setFromAxisAngle(axis,threadMotion.angleRadians).multiply(record.baseQuaternion);
      }
      const tolerance=ASSEMBLY_TRAINING[S.assemblyId]?.toleranceMm||2;
      if (record.object.position.distanceTo(record.basePosition)>tolerance) S.separated.add(record.id);
      else S.separated.delete(record.id);
      S.modelRoot.updateMatrixWorld(true); S.selectionHelper?.update(); updateMetrics();
      setPracticeDragColor(moved.blockedBy?0xef5b61:interaction.motion==='helical-advance'?0xf2b544:0x45d69a);
      if (moved.blockedBy && S.handMove.lastReportedBlock!==moved.blockedBy) {
        const blockedName=S.componentById.get(moved.blockedBy)?.name||moved.blockedBy;
        tracePinchInteraction('DRAG_CONSTRAINED',{recordId:record.id,blockedBy:moved.blockedBy,blockedName});
        setText('#assemblyLearningFeedback',`${record.name} blocked by ${blockedName}.`);
        setAction(`Drag constrained by ${blockedName}`); S.handMove.lastReportedBlock=moved.blockedBy;
      } else if (!moved.blockedBy) {
        S.handMove.lastReportedBlock=null;
        setText('#assemblyLearningFeedback',`Moving ${record.name}.`);
        setAction(`Moving ${record.name} on ${interaction.constraint} path`);
      }
      setText('#dragStatus',moved.blockedBy?'CONSTRAINED':'GUIDED'); updateInteractionDebug();
      return true;
    }
    if (!point) return false;
    const desired = S.handMove.initialPosition.clone().add(point.sub(S.handMove.initialPoint).multiplyScalar(unrestrictedDragGain()));
    const smoothing=S.gestureSettings.dragSmoothing;
    S.handMove.smoothedPosition.lerp(desired,1-smoothing);
    const next=S.handMove.smoothedPosition;
    const beforeMovement=dragObject.position.clone();
    const movement = next.clone().sub(dragObject.position);
    dragObject.position.copy(next);
    traceFirstComponentMovement(record,beforeMovement);
    if (S.components.length > 1 && movement.lengthSq() > .00002) S.separated.add(record.id);
    S.modelRoot.updateMatrixWorld(true); S.selectionHelper?.update(); updateMetrics();
  }
  setText('#dragStatus', 'ACTIVE'); updateInteractionDebug(); setAction(`Moving ${record.name} · drag active`);
  return Boolean(point);
}

function releaseComponent({announce = true,validatePractice = true} = {}) {
  const wasDragging = Boolean(S.handMove);
  const draggedRecord=S.handMove ? S.componentById.get(S.handMove.recordId) : null;
  const dragState=S.handMove;
  const name = draggedRecord?.name || (S.selectedId ? S.componentById.get(S.selectedId)?.name : null);
  const practiceDrop=Boolean(validatePractice && wasDragging && draggedRecord && S.handMove.practicePath && S.assemblyMode==='practice');
  tracePinchInteraction('COMPONENT_RELEASED',{recordId:draggedRecord?.id||null,dragDurationMs:dragState?.activatedAt?Math.max(0,performance.now()-dragState.activatedAt):null,practiceValidation:practiceDrop,firstMovement:!!dragState?.firstMovementLogged});
  S.handMove = null; controls.enabled = true;
  setText('#dragStatus', 'IDLE'); setPracticeDragColor(0x78a4ff);
  updateInteractionDebug();
  if (practiceDrop) {
    const accepted=checkPracticePlacement(draggedRecord.id);
    tracePinchInteraction('PRACTICE_RELEASE_VALIDATION',{recordId:draggedRecord.id,accepted,reason:accepted?'placement accepted':S.lastActionMessage});
  }
  if (announce && wasDragging && !practiceDrop) setAction(`Released ${name || 'component'} · drag inactive`);
  return wasDragging;
}
function selectedObjectForGesture() {
  const record = S.selectedId ? S.componentById.get(S.selectedId) : null;
  if (!record) return null;
  return record.isWholeModel ? S.modelRoot : record.object;
}

function rotateObjectAroundWorldAxis(object, worldAxis, angle) {
  if (!object || !Number.isFinite(angle) || Math.abs(angle) < 1e-7) return false;
  object.updateWorldMatrix(true, false);
  const beforeBounds = new THREE.Box3().setFromObject(object);
  if (beforeBounds.isEmpty()) return false;
  const parent = object.parent;
  const centerInParent = beforeBounds.getCenter(new THREE.Vector3());
  if (parent) centerInParent.copy(parent.worldToLocal(centerInParent));
  const parentRotation = new THREE.Quaternion();
  if (parent) parent.getWorldQuaternion(parentRotation);
  const localAxis = worldAxis.clone().applyQuaternion(parentRotation.invert()).normalize();
  object.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(localAxis, angle));
  object.updateWorldMatrix(true, false);
  const afterBounds = new THREE.Box3().setFromObject(object);
  if (afterBounds.isEmpty()) return false;
  const rotatedCenterInParent = afterBounds.getCenter(new THREE.Vector3());
  if (parent) parent.worldToLocal(rotatedCenterInParent);
  object.position.add(centerInParent.sub(rotatedCenterInParent));
  object.updateWorldMatrix(true, false);
  return true;
}

function rotateAssemblyByHand({dx,dy}) {
  if (S.assemblyMode === 'practice') return reportTrainingActionBlock();
  if (!S.modelRoot || !Number.isFinite(dx) || !Number.isFinite(dy)) return false;
  const sensitivity=S.gestureSettings.rotationSensitivity*S.gestureSettings.movementSensitivity;
  const yaw=THREE.MathUtils.clamp(dx*sensitivity*3.2,-.075,.075);
  const pitch=THREE.MathUtils.clamp(dy*sensitivity*2.8,-.065,.065);
  const cameraRight=new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld,0).normalize();
  const yawed=rotateObjectAroundWorldAxis(S.modelRoot,new THREE.Vector3(0,1,0),yaw);
  const pitched=rotateObjectAroundWorldAxis(S.modelRoot,cameraRight,pitch);
  if (!yawed && !pitched) return false;
  S.modelRoot.updateMatrixWorld(true); S.selectionHelper?.update(); updateMetrics();
  return true;
}

function zoomCameraByGesture({delta}) {
  if (!camera || !controls || !Number.isFinite(delta)) return false;
  const offset=camera.position.clone().sub(controls.target), distance=offset.length();
  const factor=Math.exp(-THREE.MathUtils.clamp(delta*S.gestureSettings.zoomSensitivity*S.gestureSettings.movementSensitivity*1.25,-.16,.16));
  const next=THREE.MathUtils.clamp(distance*factor,controls.minDistance,controls.maxDistance);
  if (Math.abs(next-distance)<1e-6) return false;
  camera.position.copy(controls.target).addScaledVector(offset.normalize(),next); controls.update();
  return true;
}

function swipeCamera(direction) {
  if (!camera || !controls || !Number.isFinite(direction)) return false;
  const offset=camera.position.clone().sub(controls.target);
  offset.applyAxisAngle(camera.up.clone().normalize(),THREE.MathUtils.clamp(direction,-1,1)*Math.PI/6*S.gestureSettings.cameraOrbitSensitivity*S.gestureSettings.movementSensitivity);
  camera.position.copy(controls.target).add(offset); controls.update();
  setAction(direction<0?'Hand swipe: camera rotated left':'Hand swipe: camera rotated right');
  return true;
}

function rotateMechanicalInput({deltaAngle}) {
  if (S.assemblyMode === 'practice') return reportTrainingActionBlock();
  if (!Number.isFinite(deltaAngle) || S.exploded) return false;
  const record=S.selectedId ? S.componentById.get(S.selectedId) : null;
  if (!record) { setAction('Select a supported shaft, crank or impeller before circling'); return false; }
  if (S.assemblyId==='screw-jack' && record.id==='power-screw' && S.mechanismController) {
    const before=S.mechanismController.travelMm;
    operateScrewJack(deltaAngle/(Math.PI*2)*S.gestureSettings.rotationSensitivity*S.gestureSettings.movementSensitivity);
    return Math.abs(S.mechanismController.travelMm-before)>.0001;
  }
  const motion=S.assemblySpec?.motion;
  const linkedIds=new Set([
    ...(motion?.inputIds||[]),...(motion?.crankshaftIds||[]),...(motion?.crankDiscIds||[]),
    ...(motion?.flywheelIds||[]),...(motion?.rotatingIds||[])
  ]);
  if (!S.motionController || !linkedIds.has(record.id) || S.motionController.unit!=='deg') {
    setAction('Circular motion needs a selected input shaft, crankshaft or impeller with a supported rotation controller');
    return false;
  }
  const before=S.motionController.value;
  operateAssemblyMotion(deltaAngle*180/Math.PI*S.gestureSettings.rotationSensitivity*S.gestureSettings.movementSensitivity);
  return Math.abs(S.motionController.value-before)>.0001;
}

function moveSupportedSlider({deltaY,direction}={}) {
  if (S.assemblyMode === 'practice') return reportTrainingActionBlock();
  if (S.exploded) return false;
  const record=S.selectedId ? S.componentById.get(S.selectedId) : null;
  if (!record) { setAction('Select the screw or piston before moving it with a vertical point'); return false; }
  const amount=Number.isFinite(deltaY) ? THREE.MathUtils.clamp(-deltaY*S.gestureSettings.slideSensitivity*S.gestureSettings.movementSensitivity*18,-2.5,2.5)
    : direction==='FINGER UP' ? .5*S.gestureSettings.slideSensitivity*S.gestureSettings.movementSensitivity
      : direction==='FINGER DOWN' ? -.5*S.gestureSettings.slideSensitivity*S.gestureSettings.movementSensitivity : 0;
  if (Math.abs(amount)<.015) return false;
  if (S.assemblyId==='screw-jack' && record.id==='power-screw' && S.mechanismController) {
    const before=S.mechanismController.travelMm;
    operateScrewJack(amount/ S.mechanismController.pitchMm);
    return Math.abs(S.mechanismController.travelMm-before)>.0001;
  }
  const movingIds=S.assemblySpec?.motion?.movingIds||[];
  if (S.motionController?.unit!=='mm' || !movingIds.includes(record.id)) {
    setAction('Vertical finger motion only moves a component with a supported sliding controller');
    return false;
  }
  const before=S.motionController.value;
  operateAssemblyMotion(amount);
  return Math.abs(S.motionController.value-before)>.0001;
}

function startMechanismRun() {
  if (S.assemblyMode === 'practice') return reportTrainingActionBlock();
  if (S.palmMotionActive || S.exploded || (!S.mechanismController && !S.motionController)) return false;
  S.palmMotionActive=true; S.palmMotionDirection=1;
  let last=0;
  const tick=time=>{
    S.palmMotionRaf=null;
    if (!S.palmMotionActive || !engine || engine.activeGesture!=='PALM HOLD' || S.exploded) { stopMechanismRun(); return; }
    const dt=last ? Math.min(.08,(time-last)/1000) : .033; last=time;
    if (S.mechanismController) {
      const before=S.mechanismController.travelMm;
      operateScrewJack(dt*.22);
      if (Math.abs(S.mechanismController.travelMm-before)<.0001 && before>=S.mechanismController.maxTravelMm) { stopMechanismRun(); setAction('Mechanism paused at its travel limit'); return; }
    } else if (S.motionController) {
      const controller=S.motionController;
      let step=(controller.unit==='mm'?18:90)*dt*S.palmMotionDirection;
      let next=controller.value+step;
      if (controller.unit==='mm' && next>=controller.max) { next=controller.max; S.palmMotionDirection=-1; }
      else if (controller.unit==='mm' && next<=controller.min) { next=controller.min; S.palmMotionDirection=1; }
      else if (controller.unit!=='mm' && next>=controller.max) next=controller.min;
      if (controller.set(next)!==undefined) {
        S.modelRoot?.updateMatrixWorld(true); S.selectionHelper?.update(); updateMechanismControls();
      }
    }
    S.palmMotionRaf=requestAnimationFrame(tick);
  };
  setAction('Palm hold: mechanism running; release your palm to pause');
  S.palmMotionRaf=requestAnimationFrame(tick);
  return true;
}

function stopMechanismRun() {
  const wasActive=S.palmMotionActive;
  S.palmMotionActive=false;
  if (S.palmMotionRaf!==null) cancelAnimationFrame(S.palmMotionRaf);
  S.palmMotionRaf=null;
  if (wasActive) setAction('Palm released: mechanism paused safely');
  return wasActive;
}

function confirmGesturePlacement() {
  if (S.assemblyMode==='practice' && ASSEMBLY_TRAINING[S.assemblyId]) return checkPracticePlacement();
  return confirmSelection();
}

function activateGestureLearnMode() {
  if (S.assemblyMode === 'practice') return reportTrainingActionBlock();
  if (S.assemblySpec) setAssemblyLearnMode();
  setDashboardSection('Explore');
  setAction('Three-finger hold: Learn Mode is active');
  return true;
}

function requestGestureHint() {
  if (S.assemblyMode==='practice' && ASSEMBLY_TRAINING[S.assemblyId]) {
    const id=$('#practiceComponentSelect')?.value;
    const record=S.componentById.get(id);
    if (record) {
      const hint=`${record.name}: ${practiceRequiredAction(record)}.`;
      setText('#assemblyLearningFeedback',hint); setAction(hint); return true;
    }
  }
  if (learningSession) { setPracticeFeedback(GESTURE_ACTION_GUIDANCE[learningSession.target]||'Follow the pose description and keep the landmark confidence steady.'); setAction('Hint shown for the active gesture practice'); return true; }
  const record=S.selectedId ? S.componentById.get(S.selectedId) : null;
  setAction(record ? `Hint: ${record.description||record.name}` : 'Choose a gesture practice or assembly step to request a hint');
  return Boolean(record || S.assemblySpec);
}

function panCameraByHand({dx, dy}) {
  if (!camera || !controls || !Number.isFinite(dx) || !Number.isFinite(dy)) return false;
  const distance = camera.position.distanceTo(controls.target);
  const visibleHeight = 2 * distance * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const visibleWidth = visibleHeight * camera.aspect;
  const cameraRight = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0).normalize();
  const cameraUp = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1).normalize();
  const sensitivity=S.gestureSettings.cameraPanSensitivity*S.gestureSettings.movementSensitivity;
  const shift = cameraRight.multiplyScalar(THREE.MathUtils.clamp(dx*sensitivity, -.035, .035) * visibleWidth)
    .add(cameraUp.multiplyScalar(THREE.MathUtils.clamp(dy*sensitivity, -.035, .035) * visibleHeight));
  if (shift.lengthSq() < 1e-10) return false;
  camera.position.add(shift); controls.target.add(shift); controls.update();
  return true;
}

function setFreeOrbitActive(active) {
  freeOrbitActive=Boolean(active);
  setAction(freeOrbitActive?'Free 360° Orbit active: move your L-shaped hand to orbit the camera':'Free 360° Orbit released');
  return true;
}

function orbitCameraByHand({dx,dy}) {
  if (!freeOrbitActive || !camera || !controls || !Number.isFinite(dx) || !Number.isFinite(dy)) return false;
  const target=S.cameraSnapshot?.target || controls.target;
  controls.target.copy(target);
  const up=camera.up.clone().normalize();
  const toY=new THREE.Quaternion().setFromUnitVectors(up,new THREE.Vector3(0,1,0));
  const fromY=toY.clone().invert();
  const offset=camera.position.clone().sub(target).applyQuaternion(toY);
  if (offset.lengthSq()<1e-10) return false;
  const spherical=new THREE.Spherical().setFromVector3(offset);
  const gain=S.gestureSettings.freeOrbitSensitivity*S.gestureSettings.movementSensitivity;
  spherical.theta-=dx*gain*2.3;
  spherical.phi=THREE.MathUtils.clamp(spherical.phi+dy*gain*1.6,.035,Math.PI-.035);
  camera.position.copy(target).add(new THREE.Vector3().setFromSpherical(spherical).applyQuaternion(fromY));
  camera.lookAt(target);
  controls.update();
  return true;
}

function confirmSelection() {
  const record = S.selectedId ? S.componentById.get(S.selectedId) : null;
  if (!record) { setAction('Thumbs up recognized; pinch or point at a component first'); return false; }
  if (S.selectionHelper?.material?.color) S.selectionHelper.material.color.setHex(0x67e59c);
  setAction(`Confirmed selection: ${record.name}`);
  return true;
}

function inspectAt(position) {
  if (!S.modelRoot || !position || !Number.isFinite(position.x) || !Number.isFinite(position.y)) return false;
  const {record} = raycastModelAt(handPointToNdc(position));
  if (!record) { setAction('Pointing detected; point at a component to inspect it'); return false; }
  releaseComponent({announce: false});
  if (!selectComponent(record.id)) return false;
  setAction(`Inspecting ${record.name}`);
  return true;
}

function componentDimensionSummary(record) {
  const definition=S.assemblySpec?.definitions?.find(item=>item.id===record.definitionId);
  if (!definition?.geometry?.length) return 'Dimensions: not supplied by this model manifest.';
  const details=[];
  for (const feature of definition.geometry.slice(0,4)) {
    if (feature.size) details.push(`box ${feature.size.join(' × ')} mm`);
    else if (feature.radius!=null) details.push(`Ø${(feature.radius*2).toFixed(1)} × ${feature.length??'?'} mm`);
    else if (feature.outerRadius!=null) details.push(`OD Ø${(feature.outerRadius*2).toFixed(1)}, ID Ø${((feature.innerRadius||0)*2).toFixed(1)} × ${feature.length??'?'} mm`);
    else if (feature.teeth!=null) details.push(`${feature.teeth} teeth, module ${feature.module} mm, face ${feature.faceWidth??'?'} mm`);
    else if (feature.module!=null) details.push(`module ${feature.module} mm, face ${feature.faceWidth??'?'} mm`);
    else if (feature.length!=null || feature.width!=null || feature.height!=null) details.push([feature.length,feature.width,feature.height].filter(Number.isFinite).join(' × ')+' mm');
  }
  return details.length ? `Dimensions: ${details.join('; ')}.` : 'Dimensions: detailed parameters are in the assembly specification.';
}

function inspectDetailedAt(position) {
  if (!inspectAt(position)) return false;
  const record=S.selectedId ? S.componentById.get(S.selectedId) : null;
  if (!record) return false;
  const parent=S.hierarchyNodes.find(item=>item.id===record.parentId)?.name
    || S.componentById.get(record.parentId)?.name || S.assemblySpec?.title || S.modelName || 'Uploaded model';
  const related=S.components.filter(item=>item.id!==record.id && item.parentId===record.parentId).slice(0,5).map(item=>item.name);
  const lines=[record.description||'Function details are not supplied for this component.',
    record.material?`Material: ${record.material}`:'Material: not supplied by the model manifest.',
    componentDimensionSummary(record),`Parent assembly/group: ${parent}`,
    `Related components: ${related.length?related.join(', '):'not listed in the source hierarchy.'}`];
  setText('#selectedDescription',lines.join(' '));
  setAction(`Detailed information: ${record.name}`);
  return true;
}

function zoomScene(direction) {
  if (!camera || !controls) return false;
  camera.position.sub(controls.target).multiplyScalar(direction > 0 ? .9 : 1.1).add(controls.target); controls.update();
  return true;
}
function animate() {
  if (document.hidden) { renderRaf = null; lastRenderStartedAt=null; return; }
  const frameStarted=cursorDiagnosticsActive()?performance.now():0;
  const renderStarted=cursorDiagnosticsActive()?performance.now():0;
  if(cursorDiagnosticsActive()) {
    lastRenderIntervalMs=lastRenderStartedAt===null?null:frameStarted-lastRenderStartedAt;
    lastRenderStartedAt=frameStarted;
  }
  controls?.update(); renderer?.render(scene,camera);
  if(cursorDiagnosticsActive()) {
    renderTimingSamples.push({renderMs:performance.now()-renderStarted,frameIntervalMs:lastRenderIntervalMs});
    if(renderTimingSamples.length>CURSOR_DIAGNOSTIC_SAMPLE_LIMIT)renderTimingSamples.shift();
  }
  schedulePendingHandResultAfterRender();
  renderRaf = requestAnimationFrame(animate);
}

let lastRenderIntervalMs=null;
function schedulePendingHandResultAfterRender() {
  const frame=S.pendingHandResultFrame;
  if(!frame)return;
  S.pendingHandResultFrame=null;
  if(!cursorFrameIsCurrent(frame,S.trackingGeneration,S.lastAppliedHandFrame)||!S.cameraOn||!S.trackingOn)return;
  if(frame.timing) {
    const renderedAt=performance.now();
    frame.timing.resultToRafMs=renderedAt-frame.receivedAt;
    frame.timing.frameToRafMs=Number.isFinite(frame.frameObservedAt)?renderedAt-frame.frameObservedAt:null;
    frame.timing.renderedAt=renderedAt;
  }
  // The current Three.js rAF/render task returns before this timer runs, allowing its frame to paint first.
  S.trackingResultTimer=setTimeout(()=>{
    S.trackingResultTimer=null;
    finishHandTrackingResult(frame);
  },0);
}

function handleRenderVisibilityChange() {
  if (document.hidden) {
    if (renderRaf !== null) cancelAnimationFrame(renderRaf);
    renderRaf = null;
    lastRenderStartedAt=null;
    if(S.pendingHandResultFrame) {
      const frame=S.pendingHandResultFrame;
      S.pendingHandResultFrame=null;
      finishHandTrackingResult(frame);
    }
    return;
  }
  if (renderRaf === null) renderRaf = requestAnimationFrame(animate);
}

function createHandTrackingWorker(attempt,config=S.handInferenceConfig) {
  return new Promise((resolve, reject) => {
    let settled=false;
    const worker=new Worker(new URL('./hand_tracking_worker.js?v=20261129-single-hand-gpu-v1',import.meta.url),
      {type:'module',name:'break2learn-hand-tracker'});
    S.handWorker=worker;
    const timeout=setTimeout(()=>finish(new Error('MediaPipe worker initialization timed out after 30 seconds.')),30000);
    const finish=error=>{
      if (settled) return;
      settled=true; clearTimeout(timeout); S.handWorkerInitReject=null;
      if (error) reject(error); else resolve(worker);
    };
    S.handWorkerInitReject=error=>finish(error);
    worker.onmessage=event=>{
      const message=event.data||{};
      if (attempt!==S.trackingGeneration) return;
      if (message.requestGeneration!==attempt) return;
      if (message.type==='ready') {
        if(message.delegate!==config.delegate||message.numHands!==config.numHands)finish(new Error(`MediaPipe worker initialized ${message.delegate||'unknown'} / ${message.numHands||'unknown'} hand(s) instead of ${config.delegate} / ${config.numHands}.`));
        else { S.mediaPipeSource=message.source||'MediaPipe worker'; finish(); }
      } else if (message.type==='init-error') finish(new Error(message.error||'MediaPipe worker failed to initialize.'));
      else if (message.type==='result') applyHandTrackingResult(message,attempt);
      else if (message.type==='frame-error') handleTrackingFailure(new Error(message.error||'Hand inference failed.'),attempt);
    };
    worker.onerror=event=>{
      const error=new Error(event.message||'MediaPipe worker failed.');
      if (settled) handleTrackingFailure(error,attempt); else finish(error);
    };
    worker.postMessage({type:'init',requestGeneration:attempt,sources:MEDIAPIPE_SOURCES,
      modelAssetPath:HAND_LANDMARKER_MODEL_URL,delegate:config.delegate,numHands:config.numHands});
  });
}

async function startTracking({config=S.handInferenceConfig}={}) {
  if (!S.cameraOn || S.cameraBusy || S.trackingBusy || S.trackingOn) return;
  S.handInferenceConfig=normalizeHandTrackingConfig(config);
  const attempt = ++S.trackingGeneration;
  S.trackingBusy = true; S.trackingError = false; S.primaryHand = null; S.primaryHandedness = null;
  S.handCursorSensitivityPivot=null; S.filteredCursorLandmark=null; handCursorFilter.reset();
  S.lastLandmarks = []; S.lastVideoTime = -1; S.lastFrameObservedAt=null;
  S.lastInferenceStartedAt=-Infinity; S.lastInferenceTimestamp=0; S.handInferencePending=false;
  S.lastInferenceMs=null; S.lastInferenceDelegate=S.handInferenceConfig.delegate;
  S.handResultTimes=[]; S.handInferenceTimes=[]; S.handResultAgeSamples=[];
  S.lastHandResultAgeMs=null; S.lastHandResultAgeSource='unavailable';
  S.lastInferenceInputWidth=0; S.lastInferenceInputHeight=0;
  S.lastAppliedHandFrame=0; S.lastHandFrameWidth=0; S.lastHandFrameHeight=0;
  setModelStatus('LOADING'); setHandStatus('LOADING MEDIAPIPE');
  setText('#trackState', 'LOADING MODEL'); setText('#trackGesture', 'NONE'); setText('#topGesture', 'NONE');
  setText('#handCount', '0'); setText('#landmarkCount', '0'); setText('#handIdentity', '\u2014');
  drawHandSkeleton([]); updateHandCursor(null); setAction(`Loading MediaPipe ${MEDIAPIPE_VERSION}...`);
  updateCameraControls();
  try {
    const worker = await createHandTrackingWorker(attempt,S.handInferenceConfig);
    if (!worker || attempt!==S.trackingGeneration || !S.cameraOn) return;
    S.trackingBusy = false; S.trackingOn = true;
    setModelStatus('READY'); setHandStatus('TRACKING ACTIVE', true);
    setText('#trackState', 'SEARCHING FOR HAND'); setText('#trackGesture', 'NONE'); setText('#topGesture', 'NONE');
    setAction(`MediaPipe ${MEDIAPIPE_VERSION} ready via ${S.mediaPipeSource}; show one or two hands`);
    updateCameraControls(); updateHandInferenceReadout(); scheduleTrackingFrame(attempt);
  } catch (error) {
    if (!S.cameraOn || attempt !== S.trackingGeneration) return;
    console.error('MediaPipe initialization failed:', error);
    terminateHandTrackingWorker(); S.trackingBusy = false; S.trackingOn = false; S.trackingError = true;
    S.lastLandmarks = []; S.primaryHand = null; setModelStatus('ERROR'); setHandStatus('TRACKING ERROR');
    setText('#trackState', 'MODEL LOAD ERROR'); setText('#trackGesture', 'NONE'); setText('#topGesture', 'NONE');
    setText('#handCount', '0'); setText('#landmarkCount', '0'); setText('#handIdentity', '\u2014');
    drawHandSkeleton([]); updateHandCursor(null);
    setAction(`Hand tracking could not load: ${(error?.message || String(error)).slice(0, 260)}`);
    updateCameraControls(); updateHandInferenceReadout();
  }
}

function setModelStatus(status) { setText('#handModelStatus', status); }

function setHandStatus(status, active = false) {
  setText('#handPanelStatus', status); $('#handPanelStatus').classList.toggle('active', active);
}

function getHandednessLabel(result, index) {
  const handedness = result.handedness || result.handednesses || [];
  const entry = handedness[index];
  const category = Array.isArray(entry) ? entry[0] : entry;
  return category?.displayName || category?.categoryName || category?.category || '';
}

function setHandSummary(result, hands) {
  setText('#handCount', String(hands.length));
  setText('#landmarkCount', hands.length ? '21 per hand' : '0');
  const labels = hands.map((_, index) => getHandednessLabel(result, index) || 'Unknown');
  setText('#handIdentity', labels.length ? labels.join(' / ') : '\u2014');
  setText('#studioHandCount',String(hands.length));
  setText('#studioLandmarkCount',hands.length?`${hands.length*21} (${hands.length} × 21)`:'0');
  setText('#studioHandedness',labels.length?labels.join(' / '):'—');
}

function mapHandPointToPreview(point, video, width, height) {
  const sourceRatio = (video.videoWidth || width) / Math.max(video.videoHeight || height, 1);
  const panelRatio = width / height;
  const drawnWidth = sourceRatio > panelRatio ? height * sourceRatio : width;
  const drawnHeight = sourceRatio > panelRatio ? height : width / sourceRatio;
  return {
    x: drawnWidth * (1 - point.x) - (drawnWidth - width) / 2,
    y: drawnHeight * point.y - (drawnHeight - height) / 2
  };
}

function drawHandSkeleton(hands) {
  const canvas = $('#handSkeleton'); const panel = $('.hand-preview');
  const video = $('#cameraVideo'); const liveCamera = S.cameraOn && Boolean(video.srcObject);
  video.classList.toggle('active', liveCamera);
  const rect = panel.getBoundingClientRect(); const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.max(1, rect.width), height = Math.max(1, rect.height);
  if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
    canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr);
  }
  const detected = Boolean(hands?.length);
  canvas.style.display = detected ? 'block' : 'none'; $('#handEmpty').style.display = detected || liveCamera ? 'none' : 'flex';
  const context = canvas.getContext('2d');
  if (!detected) { context.setTransform(1, 0, 0, 1, 0, 0); context.clearRect(0, 0, canvas.width, canvas.height); return; }
  context.setTransform(dpr, 0, 0, dpr, 0, 0); context.clearRect(0, 0, width, height);
  const links = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17]];
  context.lineCap = 'round'; context.lineJoin = 'round';
  for (const hand of hands) {
    if (hand.length !== 21) throw new Error(`Expected 21 landmarks for a hand, received ${hand.length}.`);
    const points = hand.map(point => mapHandPointToPreview(point, video, width, height));
    context.strokeStyle = '#38ff86'; context.lineWidth = 2.6; context.shadowColor = '#20ff75'; context.shadowBlur = 6;
    context.beginPath(); for (const [a, b] of links) { context.moveTo(points[a].x, points[a].y); context.lineTo(points[b].x, points[b].y); } context.stroke();
    context.shadowBlur = 8;
    for (let index = 0; index < points.length; index++) {
      context.beginPath(); context.fillStyle = [4,8,12,16,20].includes(index) ? '#caffda' : '#30ff83';
      context.arc(points[index].x, points[index].y, [4,8,12,16,20].includes(index) ? 4.2 : 3.1, 0, Math.PI * 2); context.fill();
    }
  }
}

function updateHandCursor(indexTip) {
  const cursor = $('#handCursor'); const video = $('#cameraVideo');
  if (!indexTip || !S.cameraOn || !S.trackingOn) {
    cursor.style.display = 'none'; return;
  }
  const rect = $('.hand-preview').getBoundingClientRect();
  const target = mapHandPointToPreview(indexTip, video, Math.max(1, rect.width), Math.max(1, rect.height));
  setCursorScreenPosition(cursor,target.x,target.y);
  if(cursor.style.display!=='block')cursor.style.display='block';
}

function raycastViewportHandCursor(mapped,{updateDebug=true,timing=null}={}) {
  const started=timing?performance.now():0;
  pointer ||= new THREE.Vector2();
  pointer.set(mapped.ndcX,mapped.ndcY);
  const {record}=raycastModelAt(pointer,{updateDebug});
  const hit=record?'true':'false';
  const cursor=$('#handRing');
  if(cursor.dataset.hit!==hit)cursor.dataset.hit=hit;
  if(timing)timing.raycastMs=performance.now()-started;
  return record;
}

function currentHandCursorMovement() {
  if(CURSOR_TEST_ACTIVE&&S.cursorTestMode==='raw')return {range:S.cursorTestRange,sensitivity:S.cursorTestSensitivity};
  return {responseExponent:HAND_CURSOR_SENSITIVITY_PRESETS[S.handCursorSensitivity]||1,
    pivot:S.handCursorSensitivityPivot};
}

function setHandCursorSensitivity(value) {
  if(!Object.hasOwn(HAND_CURSOR_SENSITIVITY_PRESETS,value)||value===S.handCursorSensitivity)return false;
  const rawMode=CURSOR_TEST_ACTIVE&&S.cursorTestMode==='raw';
  const previous=S.lastHandViewport,tip=rawMode?S.primaryHand?.[8]:(S.filteredCursorLandmark||S.primaryHand?.[8]);
  let pivot=null;
  if(!rawMode&&tip&&previous&&Number.isFinite(previous.normalizedX)&&Number.isFinite(previous.normalizedY)
    &&Number.isFinite(previous.movementInputX)&&Number.isFinite(previous.movementInputY)) {
    pivot={input:{x:previous.movementInputX,y:previous.movementInputY},output:{x:previous.normalizedX,y:previous.normalizedY}};
  }
  S.handCursorSensitivity=value;
  if(!rawMode)S.handCursorSensitivityPivot=pivot;
  try { localStorage.setItem(HAND_CURSOR_SENSITIVITY_KEY,value); } catch {}
  const control=$('#handCursorSensitivity');
  if(control&&control.value!==value)control.value=value;
  if(tip&&S.cameraOn&&S.trackingOn&&!rawMode)updateViewportHandCursor(tip,{updateDebug:false});
  return true;
}

function mapHandTipToViewer(indexTip) {
  const viewportRect=$('#viewport').getBoundingClientRect();
  const canvasRect=renderer?.domElement?.getBoundingClientRect();
  return mapHandLandmarkToViewport(indexTip,viewportRect,canvasRect,true,currentHandCursorMovement());
}

function presentViewportHandCursor(mapped,source='live') {
  if(!mapped)return false;
  const cursor=$('#handRing');
  const changed=!S.lastCursorPosition||S.lastCursorPosition.x!==mapped.x||S.lastCursorPosition.y!==mapped.y;
  setCursorScreenPosition(cursor,mapped.x,mapped.y);
  if(cursor.style.display!=='block')cursor.style.display='block';
  const now=performance.now();
  if(changed) {
    S.cursorPositionTimes.push(now); while(S.cursorPositionTimes.length>180)S.cursorPositionTimes.shift();
    S.lastCursorPositionAt=now; S.lastCursorPosition={x:mapped.x,y:mapped.y};
  }
  S.cursorTestSource=source;
  return changed;
}

function mapMouseToViewportCursor(event) {
  if(!CURSOR_TEST_ACTIVE||S.cursorTestMode!=='mouse')return null;
  const viewportRect=$('#viewport').getBoundingClientRect();
  const canvasRect=renderer?.domElement?.getBoundingClientRect();
  if(!canvasRect?.width||!canvasRect?.height)return null;
  const point={x:THREE.MathUtils.clamp((event.clientX-canvasRect.left)/canvasRect.width,0,1),
    y:THREE.MathUtils.clamp((event.clientY-canvasRect.top)/canvasRect.height,0,1)};
  const mapped=mapHandLandmarkToViewport(point,viewportRect,canvasRect,false);
  if(mapped)presentViewportHandCursor(mapped,'mouse');
  return mapped;
}

function simulateCursorTestLandmark(point) {
  if(!CURSOR_TEST_ACTIVE||!point)return null;
  const mapped=mapHandTipToViewer(point);
  if(mapped)presentViewportHandCursor(mapped,'simulated');
  return mapped;
}

function updateViewportHandCursor(indexTip,{updateDebug=true,deferRaycast=false,timing=null}={}) {
  const cursor=$('#handRing');
  const viewport=$('#viewport');
  const canvas=renderer?.domElement;
  if (!indexTip || !S.cameraOn || !S.trackingOn || !canvas) {
    cursor.style.display='none'; S.lastHandViewport=null; S.lastCursorPosition=null; S.lastRaycastHit=null; S.lastRaycastComponentId=null;
    if(updateDebug)updateInteractionDebug(); return null;
  }
  const viewportRect=viewport.getBoundingClientRect();
  if (!(viewportRect.width>0) || !(viewportRect.height>0)) {
    cursor.style.display='none'; S.lastHandViewport=null; S.lastCursorPosition=null; S.lastRaycastHit=null; S.lastRaycastComponentId=null;
    if(updateDebug)updateInteractionDebug(); return null;
  }
  const mappingStarted=timing?performance.now():0;
  const canvasRect=canvas.getBoundingClientRect();
  let mapped=mapHandLandmarkToViewport(indexTip,viewportRect,canvasRect,true,currentHandCursorMovement());
  if(mapped&&!S.handCursorSensitivityPivot&&S.handCursorSensitivity!=='normal'
    &&!(CURSOR_TEST_ACTIVE&&S.cursorTestMode==='raw')) {
    S.handCursorSensitivityPivot={
      input:{x:mapped.movementInputX,y:mapped.movementInputY},
      output:{x:mapped.normalizedX,y:mapped.normalizedY}
    };
    mapped=mapHandLandmarkToViewport(indexTip,viewportRect,canvasRect,true,currentHandCursorMovement())||mapped;
  }
  if(timing)timing.mappingMs=performance.now()-mappingStarted;
  if (!mapped) {
    cursor.style.display='none'; S.lastHandViewport=null; S.lastCursorPosition=null; S.lastRaycastHit=false; S.lastRaycastComponentId=null;
    if(updateDebug)updateInteractionDebug(); return null;
  }
  S.lastHandViewport={...mapped,viewportWidth:viewportRect.width,viewportHeight:viewportRect.height,
    frameWidth:$('#cameraVideo').videoWidth||0,frameHeight:$('#cameraVideo').videoHeight||0};
  const domStarted=timing?performance.now():0;
  mapped.cursorChanged=presentViewportHandCursor(mapped,'live');
  const readoutNow=performance.now();
  if(!(CURSOR_TEST_ACTIVE&&S.cursorTestMode==='raw')&&readoutNow-lastViewportReadoutAt>=CURSOR_READOUT_INTERVAL_MS) {
    lastViewportReadoutAt=readoutNow;
    const coordinates=$('#viewportHandCoordinates');
    const coordinateText=`${Math.round(mapped.clientX)}, ${Math.round(mapped.clientY)} px`;
    if(coordinates.textContent!==coordinateText)coordinates.textContent=coordinateText;
    const coordinateTitle=`Video frame ${S.lastHandViewport.frameWidth} x ${S.lastHandViewport.frameHeight}; viewport ${Math.round(viewportRect.width)} x ${Math.round(viewportRect.height)}; NDC ${mapped.ndcX.toFixed(3)}, ${mapped.ndcY.toFixed(3)}`;
    if(coordinates.title!==coordinateTitle)coordinates.title=coordinateTitle;
  }
  if(timing)timing.domMs=performance.now()-domStarted;
  if(deferRaycast)return mapped;
  const record=raycastViewportHandCursor(mapped,{updateDebug,timing});
  if(updateDebug)updateInteractionDebug();
  return record;
}

function choosePrimaryHand(result, hands) {
  const validIndices=(hands||[]).map((hand,index)=>Array.isArray(hand)&&hand.length===21?index:-1).filter(index=>index>=0);
  if (!validIndices.length) { S.primaryHand = null; S.primaryHandedness = null; S.primaryHandIndex = 0; return null; }
  const labels = hands.map((_, index) => getHandednessLabel(result, index).toLowerCase());
  const preference=S.gestureSettings.handPreference;
  let index=-1;
  if (preference==='left' || preference==='right') {
    index=validIndices.find(handIndex=>labels[handIndex]===preference)??-1;
  } else {
    const previousLabelIndex=S.primaryHandedness
      ?validIndices.find(handIndex=>labels[handIndex]===S.primaryHandedness)??-1
      :-1;
    const previousIndex=validIndices.includes(S.primaryHandIndex)?S.primaryHandIndex:-1;
    index=previousLabelIndex>=0?previousLabelIndex:previousIndex>=0?previousIndex:validIndices[0];
  }
  S.primaryHand = validIndices.includes(index) ? hands[index] : null;
  if (index < 0) return null;
  S.primaryHandedness=labels[index]||''; S.primaryHandIndex=index;
  return [hands[index], ...validIndices.filter(handIndex=>handIndex!==index).map(handIndex=>hands[handIndex])];
}

function scheduleTrackingFrame(generation, delay=0) {
  if (S.trackingTimer!==null) clearTimeout(S.trackingTimer);
  if (generation!==S.trackingGeneration || !S.cameraOn || !S.trackingOn) return;
  S.trackingTimer=setTimeout(()=>{S.trackingTimer=null;captureTrackingFrame(generation);},Math.max(0,delay));
}

async function captureTrackingFrame(generation) {
  if (generation!==S.trackingGeneration || !S.cameraOn || !S.trackingOn || !S.handWorker || S.handInferencePending) return;
  const video=$('#cameraVideo');
  if (video.readyState<2 || !video.videoWidth || !video.videoHeight) {
    scheduleTrackingFrame(generation,12); return;
  }
  if (video.currentTime===S.lastVideoTime) { scheduleTrackingFrame(generation,8); return; }
  S.handInferencePending=true;
  try {
    const measureFrame=cursorDiagnosticsActive()||Boolean(S.handBenchmark?.active);
    const frameObservedAt=performance.now();
    const frameVideoTime=video.currentTime;
    const frameGapMs=S.lastFrameObservedAt!==null?frameObservedAt-S.lastFrameObservedAt:null;
    S.lastFrameObservedAt=frameObservedAt;
    const width=video.videoWidth, height=video.videoHeight;
    const dimensions=handInputDimensions(width,height,handProfileForConfig(S.handInferenceConfig));
    const options=dimensions&&(dimensions.width!==width||dimensions.height!==height)
      ?{resizeWidth:dimensions.width,resizeHeight:dimensions.height,resizeQuality:'high'}:undefined;
    const bitmapStartedAt=measureFrame?performance.now():0;
    const bitmap=await createImageBitmap(video,options);
    const bitmapReadyAt=measureFrame?performance.now():0;
    if (generation!==S.trackingGeneration || !S.trackingOn || !S.handWorker) {
      bitmap.close(); S.handInferencePending=false; return;
    }
    S.lastVideoTime=video.currentTime;
    const now=performance.now();
    const timestamp=Math.max(now,S.lastInferenceTimestamp+1);
    S.lastInferenceTimestamp=timestamp;
    const sequence=++S.handFrameSequence;
    const postedAt=performance.now();
    S.lastInferenceStartedAt=postedAt;
    const latestVideoMetadata=S.lastVideoFrameMetadata;
    const frameMetadata=latestVideoMetadata&&Number.isFinite(latestVideoMetadata.mediaTime)
      &&Math.abs(latestVideoMetadata.mediaTime-frameVideoTime)<=.05?latestVideoMetadata:null;
    const cursorCapture={
      frameObservedAt,frameVideoTime,postedAt,
      ...(measureFrame?{frameObservedAtAbsolute:performance.timeOrigin+frameObservedAt,
        frameGapMs,postedAtAbsolute:performance.timeOrigin+postedAt}:{}),
      bitmapMs:measureFrame?bitmapReadyAt-bitmapStartedAt:null,
      captureTime:Number.isFinite(frameMetadata?.captureTime)?frameMetadata.captureTime:null,
      videoFrameMediaTime:frameMetadata?.mediaTime,presentedFrames:frameMetadata?.presentedFrames
    };
    S.handWorker.postMessage({type:'frame',requestGeneration:generation,sequence,timestamp,bitmap,cursorCapture},[bitmap]);
  } catch (error) {
    S.handInferencePending=false; handleTrackingFailure(error,generation);
  }
}

function recordHandBenchmarkFrame(message,handCount,timing,cursorAvailable=false,cursorChanged=false) {
  const run=S.handBenchmark,current=run?.current;
  if(!run?.active||!current||message.requestGeneration!==current.generation)return;
  current.rawResults++;
  if(current.rawResults<=HAND_BENCHMARK_WARMUP_FRAMES) {
    setHandBenchmarkStatus(`${handConfigLabel(current.config)} · warming up ${current.rawResults}/${HAND_BENCHMARK_WARMUP_FRAMES}`);
    return;
  }
  if(current.samples.length>=HAND_BENCHMARK_SAMPLE_COUNT)return;
  current.inputWidth=message.inputWidth||0; current.inputHeight=message.inputHeight||0;
  const sampledAt=performance.now();
  if(current.startedAt===null)current.startedAt=sampledAt;
  current.samples.push({sampledAt,cursorAvailable:Boolean(cursorAvailable),cursorUpdate:Boolean(cursorChanged),inferenceMs:message.inferenceMs,bitmapMs:timing?.bitmapMs,
    workerDeliveryMs:timing?.workerDeliveryMs,resultAgeMs:timing?.displayAgeMs??timing?.frameToResultMs,hands:handCount});
  setHandBenchmarkStatus(`${handConfigLabel(current.config)} · ${current.samples.length}/${HAND_BENCHMARK_SAMPLE_COUNT} measured frames`);
}

function handConfigLabel(config) {
  return `${handProfileForConfig(config).label} · ${config?.delegate==='GPU'?'GPU':'CPU'} · ${config?.numHands===1?'one hand':'two hands'}`;
}

function averageBenchmarkField(samples,key) {
  const values=samples.map(sample=>sample[key]).filter(Number.isFinite);
  return values.length?values.reduce((sum,value)=>sum+value,0)/values.length:null;
}

function benchmarkSampleRate(samples) {
  if(!Array.isArray(samples)||samples.length<2)return null;
  const first=samples[0].sampledAt,last=samples[samples.length-1].sampledAt;
  return Number.isFinite(first)&&Number.isFinite(last)&&last>first?(samples.length-1)*1000/(last-first):null;
}

function benchmarkCursorRate(samples) {
  const updates=(samples||[]).filter(sample=>sample.cursorUpdate);
  if(updates.length<2)return null;
  return benchmarkSampleRate(updates);
}

function scheduleHandGpuTrialWatchdog(trial) {
  if(S.handGpuTrial!==trial||!trial.active)return;
  clearTimeout(trial.watchdog);
  trial.watchdog=setTimeout(()=>{
    if(S.handGpuTrial!==trial||!trial.active)return;
    if(performance.now()-trial.lastResultAt>=2500) {
      void failHandGpuTrial(trial,'GPU returned no live inference result for 2.5 seconds.');
      return;
    }
    scheduleHandGpuTrialWatchdog(trial);
  },1000);
}

function gpuTrialWindowStatus(trial,evaluation) {
  const stats=evaluation.stats;
  const hands=Number.isFinite(stats.detectionRate)?Math.round(stats.detectionRate*100):0;
  const cursor=Number.isFinite(stats.cursorDetectionRate)?Math.round(stats.cursorDetectionRate*100):0;
  const averageMs=averageBenchmarkField(trial.samples,'inferenceMs');
  const input=trial.inputWidth&&trial.inputHeight?`${trial.inputWidth} × ${trial.inputHeight}`:'waiting for first frame';
  const writes=rollingRate(S.cursorPositionTimes,performance.now(),2000);
  const phase=evaluation.reliable?'reliable rolling window':'sampling';
  return `GPU active · 640 × 480 max · input ${input} · hand ${hands}% · usable cursor ${cursor}% · inference ${Number.isFinite(averageMs)?`${averageMs.toFixed(1)} ms avg`:'—'} · cursor writes ${writes} · ${phase} (${trial.samples.length}/${HAND_BENCHMARK_SAMPLE_COUNT}) · session only, not saved`;
}

function recordHandGpuTrialFrame(message,handCount,cursorAvailable,cursorChanged) {
  const trial=S.handGpuTrial;
  if(!trial?.active||trial.generation!==message.requestGeneration)return false;
  trial.lastResultAt=performance.now();
  scheduleHandGpuTrialWatchdog(trial);
  if(message.delegate!=='GPU') {
    void failHandGpuTrial(trial,'The live worker did not confirm the GPU delegate.','detection');
    return true;
  }
  trial.inputWidth=message.inputWidth||0; trial.inputHeight=message.inputHeight||0;
  trial.consecutiveNoHands=handCount>0?0:trial.consecutiveNoHands+1;
  trial.samples.push({sampledAt:trial.lastResultAt,inferenceMs:message.inferenceMs,hands:handCount,
    cursorAvailable:Boolean(cursorAvailable),cursorUpdate:Boolean(cursorChanged)});
  if(trial.samples.length>HAND_BENCHMARK_SAMPLE_COUNT)trial.samples.shift();
  const evaluation=evaluateHandGpuTrialWindow(trial.samples,trial.consecutiveNoHands);
  if(evaluation.failed) {
    const stats=evaluation.stats;
    void failHandGpuTrial(trial,`${evaluation.reason} (hand ${Math.round(stats.detectionRate*100)}%, usable cursor ${Math.round((stats.cursorDetectionRate||0)*100)}%).`,'detection');
    return true;
  }
  trial.qualified=evaluation.reliable;
  if(!trial.lastStatusAt||trial.lastResultAt-trial.lastStatusAt>=500||evaluation.reliable) {
    trial.lastStatusAt=trial.lastResultAt;
    setHandGpuTrialStatus(gpuTrialWindowStatus(trial,evaluation),'gpu-active');
  }
  return false;
}

async function failHandGpuTrial(trial,reason,failureKind='detection') {
  if(!trial?.active||S.handGpuTrial!==trial)return false;
  trial.active=false; clearTimeout(trial.watchdog); trial.watchdog=null;
  S.handGpuTrial=null;
  const failureLabel=failureKind==='initialization'?'GPU initialization failed':'GPU detection failed';
  setHandGpuTrialStatus(`${failureLabel}: ${reason} Restoring 640 × 480 CPU…`,failureKind==='initialization'?'gpu-initialization-failed':'gpu-detection-failed');
  await resetHandInferenceConfig({forceTrackingRestart:true,restoreReason:{failureLabel,reason}});
  return true;
}

async function tryFullResolutionGpuTracking({numHands=S.handInferenceConfig.numHands,persistOnSuccess=false}={}) {
  if(S.handGpuTrial?.active)return;
  if(S.handBenchmark?.active) { setHandGpuTrialStatus('Stop the webcam benchmark before starting the GPU trial.','benchmark-required'); return; }
  if(S.cameraBusy) { setHandGpuTrialStatus('Camera is starting. Wait for it to finish before trying 640 × 480 GPU.','camera-starting'); return; }
  if(!S.cameraOn) { setHandGpuTrialStatus('Camera is off. Start the webcam before trying 640 × 480 GPU.','camera-required'); return; }
  if(S.trackingBusy) { setHandGpuTrialStatus('Camera is live; wait for hand-tracking startup to finish, then try 640 × 480 GPU.','tracking-busy'); return; }
  if(CURSOR_TEST_ACTIVE&&S.cursorTestMode!=='normal') {
    setHandGpuTrialStatus('Switch to Normal mode to try GPU tracking with gestures and cursor mapping.','mode-required'); return;
  }
  if(S.trackingOn)stopTracking();
  const config=normalizeHandTrackingConfig({profileId:'640x480',delegate:'GPU',numHands});
  const trial={active:true,config,generation:null,samples:[],consecutiveNoHands:0,lastResultAt:0,lastStatusAt:0,
    inputWidth:0,inputHeight:0,qualified:false,watchdog:null};
  S.handGpuTrial=trial;
  S.handInferenceConfig=config;
  setHandGpuTrialStatus(`GPU initializing: loading 640 × 480 GPU with ${config.numHands} hand${config.numHands===1?'':'s'}. This trial is session-only and is not saved.`,'gpu-initializing');
  updateHandInferenceReadout();
  await startTracking({config});
  if(S.handGpuTrial!==trial)return;
  if(!S.trackingOn||S.trackingError) {
    const detail=$('#viewerAction')?.textContent||'MediaPipe GPU initialization failed.';
    await failHandGpuTrial(trial,detail,'initialization');
    return;
  }
  trial.generation=S.trackingGeneration;
  trial.lastResultAt=performance.now();
  scheduleHandGpuTrialWatchdog(trial);
  if(persistOnSuccess)S.handInferenceConfig=persistHandInferenceConfig(config);
  setHandGpuTrialStatus(`GPU active: the worker confirmed 640 × 480 GPU with ${config.numHands} hand${config.numHands===1?'':'s'}. Move your fingertip to measure real detection and cursor updates.`,'gpu-active');
}

function restoreKnownGpuBaseline() {
  if(S.handGpuTrial?.active||S.handBenchmark?.active||S.cameraBusy||S.trackingBusy||!S.cameraOn
    ||(CURSOR_TEST_ACTIVE&&S.cursorTestMode!=='normal'))return tryFullResolutionGpuTracking({numHands:2});
  const handCount=$('#handTrackingHands');
  if(handCount)handCount.value='2';
  return tryFullResolutionGpuTracking({numHands:2,persistOnSuccess:true});
}

function formatHandBenchmarkResults(results) {
  return results.map(result=>{
    const label=handConfigLabel(result.config);
    if(result.error&&!result.stats)return `${label}: unavailable · ${result.error}`;
    const stats=result.stats;
    const size=result.inputWidth&&result.inputHeight?` · input ${result.inputWidth}×${result.inputHeight}`:'';
    const timing=[['bitmap',result.bitmapAverageMs],['worker→main',result.workerDeliveryAverageMs],['cursor age',result.resultAgeAverageMs]]
      .filter(([,value])=>Number.isFinite(value)).map(([name,value])=>`${name} ${value.toFixed(1)} ms`).join(', ');
    const rate=Number.isFinite(result.resultRateHz)?`, ${result.resultRateHz.toFixed(1)} results/s`:'';
    const cursorRate=Number.isFinite(result.cursorUpdateHz)?`, ${result.cursorUpdateHz.toFixed(1)} cursor updates/s`:'';
    const cursorDetection=Number.isFinite(stats.cursorDetectionRate)?`, usable fingertip ${Math.round(stats.cursorDetectionRate*100)}%`:'';
    const cursorUpdates=Number.isFinite(result.cursorUpdateHz)?`, cursor updates ${result.cursorUpdateHz.toFixed(1)} Hz`:`, cursor updates —`;
    return `${label}${size}: ${stats.sampleCount}/${HAND_BENCHMARK_SAMPLE_COUNT}, avg ${stats.averageMs?.toFixed(1)} ms, p95 ${stats.p95Ms?.toFixed(1)} ms, max ${stats.maxMs?.toFixed(1)} ms${rate}${cursorRate}, hand ${Math.round(stats.detectionRate*100)}%${cursorDetection}${cursorUpdates}${timing?`, ${timing}`:''} · ${stats.reliable?'reliable':'not reliable'}${result.error?` · ${result.error}`:''}`;
  }).join('\n');
}

async function runHandTrackingBenchmark(mode=false) {
  const active=S.handBenchmark;
  if(active?.active) { active.cancelled=true; setHandBenchmarkStatus('Stopping after the current inference result…'); return; }
  if(S.handGpuTrial?.active) { setHandBenchmarkStatus('Restore 640 × 480 CPU before starting the configuration benchmark.'); return; }
  if(CURSOR_TEST_ACTIVE&&S.cursorTestMode==='mouse') {
    setHandBenchmarkStatus('Switch to Raw hand or Normal mode before benchmarking the webcam.'); return;
  }
  if(!S.cameraOn) {
    setHandBenchmarkStatus('Camera unavailable. Enable the webcam and hand tracking, allow browser access, then retry.'); return;
  }
  if(S.cameraBusy||S.trackingBusy) {
    setHandBenchmarkStatus('Wait for camera and MediaPipe startup to finish, then retry.'); return;
  }
  const previousConfig=normalizeHandTrackingConfig(S.handInferenceConfig);
  const optimizeSingleHandGpu=mode==='single-hand-gpu';
  const compareAll=mode===true||optimizeSingleHandGpu;
  const resolution=$('#cursorBenchmarkResolution')?.value||'640x480';
  const delegate=$('#cursorBenchmarkDelegate')?.value||'CPU';
  const baselineConfig=optimizeSingleHandGpu
    ?singleHandGpuOptimizationConfigs()[0]:previousConfig;
  const candidates=optimizeSingleHandGpu
    ?singleHandGpuOptimizationConfigs()
    :compareAll
      ?HAND_TRACKING_PROFILES.flatMap(profile=>HAND_TRACKING_DELEGATES.map(item=>normalizeHandTrackingConfig({profileId:profile.id,delegate:item,numHands:previousConfig.numHands})))
      :[normalizeHandTrackingConfig({profileId:resolution,delegate,numHands:Number($('#handTrackingHands')?.value)||previousConfig.numHands})];
  const configKey=config=>`${config.profileId}/${config.delegate}/${config.numHands}`;
  const seen=new Set();
  const configurations=[baselineConfig,...candidates].filter(config=>{
    const key=configKey(config); if(seen.has(key))return false; seen.add(key); return true;
  });
  const run={active:true,cancelled:false,current:null,results:[]};
  S.handBenchmark=run;
  if(S.trackingOn)stopTracking();
  updateCursorTestPanel(); updateHandInferenceReadout();
  setHandBenchmarkResults(optimizeSingleHandGpu
    ?'Measuring the verified 640 × 480 two-hand GPU baseline, then one-hand GPU at 640 × 480, 512 × 384 and 448 × 336. Only reliable real cursor-rate gains are applied.'
    :compareAll?'Comparing real camera profiles against the current configuration…':'Measuring the current configuration and selected candidate…');
  try {
    for(const config of configurations) {
      if(run.cancelled||!S.cameraOn)break;
      const current={config,generation:null,rawResults:0,samples:[],startedAt:null,inputWidth:0,inputHeight:0};
      run.current=current;
      setHandBenchmarkStatus(`${handConfigLabel(config)} · initializing`);
      await startTracking({config});
      if(!S.trackingOn||S.trackingError) {
        run.results.push({config,error:$('#viewerAction')?.textContent||'MediaPipe failed to initialize.'});
        stopTracking(); setHandBenchmarkResults(formatHandBenchmarkResults(run.results));
        if(configKey(config)===configKey(baselineConfig))break;
        continue;
      }
      current.generation=S.trackingGeneration;
      const deadline=performance.now()+25000;
      while(current.samples.length<HAND_BENCHMARK_SAMPLE_COUNT&&performance.now()<deadline
        &&!run.cancelled&&S.trackingOn)await new Promise(resolve=>setTimeout(resolve,100));
      const stats=summarizeHandBenchmarkSamples(current.samples);
      const lastSample=current.samples.at(-1)?.sampledAt;
      const durationMs=Number.isFinite(current.startedAt)&&Number.isFinite(lastSample)?lastSample-current.startedAt:null;
      run.results.push({config,stats,inputWidth:current.inputWidth,inputHeight:current.inputHeight,
        bitmapAverageMs:averageBenchmarkField(current.samples,'bitmapMs'),
        workerDeliveryAverageMs:averageBenchmarkField(current.samples,'workerDeliveryMs'),
        resultAgeAverageMs:averageBenchmarkField(current.samples,'resultAgeMs'),durationMs,
        resultRateHz:benchmarkSampleRate(current.samples),cursorUpdateHz:benchmarkCursorRate(current.samples),
        error:stats.sampleCount<HAND_BENCHMARK_SAMPLE_COUNT?`Only ${stats.sampleCount}/${HAND_BENCHMARK_SAMPLE_COUNT} samples completed.`:null});
      stopTracking();
      setHandBenchmarkResults(formatHandBenchmarkResults(run.results));
    }
  } catch(error) {
    run.results.push({config:run.current?.config||previousConfig,error:(error?.message||String(error)).slice(0,180)});
  }
  const baselineResult=run.results.find(result=>configKey(result.config)===configKey(baselineConfig))||null;
  const best=chooseReliableCursorRateImprovement(run.results,baselineResult);
  const cancelled=run.cancelled;
  if(best&&!cancelled) {
    S.handInferenceConfig=persistHandInferenceConfig(best.config);
    S.lastInferenceDelegate=best.config.delegate; S.lastInferenceMs=null;
    S.lastInferenceInputWidth=0; S.lastInferenceInputHeight=0;
    const baselineRate=baselineResult.cursorUpdateHz;
    setHandBenchmarkStatus(`Applied ${handConfigLabel(best.config)}: ${baselineRate.toFixed(1)} → ${best.cursorUpdateHz.toFixed(1)} actual cursor updates/s; hand ${Math.round(best.stats.detectionRate*100)}%, usable fingertip ${Math.round(best.stats.cursorDetectionRate*100)}%, p95 inference ${best.stats.p95Ms.toFixed(1)} ms. Saved in this browser.`);
  } else {
    const restoredConfig=optimizeSingleHandGpu&&!cancelled
      ?persistHandInferenceConfig(baselineConfig):previousConfig;
    S.handInferenceConfig=restoredConfig;
    S.lastInferenceDelegate=restoredConfig.delegate; S.lastInferenceMs=null;
    S.lastInferenceInputWidth=0; S.lastInferenceInputHeight=0;
    setHandBenchmarkStatus(cancelled?'Benchmark stopped; previous setting restored.'
      :optimizeSingleHandGpu?'No one-hand GPU candidate met the hand, fingertip and real cursor-rate requirements; restored 640 × 480 GPU with two hands.'
        :'No reliable cursor-rate improvement found; previous setting restored.');
  }
  S.handBenchmark=null;
  setHandBenchmarkResults(formatHandBenchmarkResults(run.results)||'No benchmark results were collected.');
  if(S.cameraOn&&!S.trackingOn&&!S.trackingBusy) {
    await startTracking({config:S.handInferenceConfig});
    if(S.trackingError&&configKey(S.handInferenceConfig)!==configKey(baselineConfig)) {
      S.handInferenceConfig=persistHandInferenceConfig(baselineConfig);
      setHandBenchmarkStatus(`Selected profile failed to restart; restored ${handConfigLabel(baselineConfig)}.`);
      await startTracking({config:S.handInferenceConfig});
    }
    if(S.trackingError) {
      S.handInferenceConfig=persistHandInferenceConfig({profileId:'640x480',delegate:'CPU',numHands:2});
      await startTracking({config:S.handInferenceConfig});
      setHandBenchmarkStatus(S.trackingOn
        ?'GPU configurations failed to restart; restored the 640 × 480 CPU two-hand fallback.'
        :`The 640 × 480 CPU two-hand fallback also failed: ${$('#viewerAction')?.textContent||'worker did not start'}`);
    }
  }
  updateCursorTestPanel(); updateHandInferenceReadout();
}

async function resetHandInferenceConfig({forceTrackingRestart=false,restoreReason=null}={}) {
  const gpuTrial=S.handGpuTrial;
  if(gpuTrial) { gpuTrial.active=false; clearTimeout(gpuTrial.watchdog); gpuTrial.watchdog=null; S.handGpuTrial=null; }
  S.handBenchmark&&(S.handBenchmark.cancelled=true);
  try { localStorage.removeItem(HAND_INFERENCE_CONFIG_KEY); } catch {}
  S.handInferenceConfig=normalizeHandTrackingConfig();
  S.lastInferenceDelegate=S.handInferenceConfig.delegate; S.lastInferenceMs=null;
  S.lastInferenceInputWidth=0; S.lastInferenceInputHeight=0; S.handInferenceTimes=[]; S.handResultTimes=[];
  S.handResultAgeSamples=[]; S.lastHandResultAgeMs=null; S.lastHandResultAgeSource='unavailable';
  setHandBenchmarkStatus('Baseline restored: 640 × 480 max, CPU.');
  setHandGpuTrialStatus('CPU restoring: restarting the 640 × 480 baseline.','cpu-restoring');
  updateHandInferenceReadout();
  const restartTracking=S.cameraOn&&(S.trackingOn||S.trackingBusy||Boolean(S.handWorker)||Boolean(gpuTrial)||forceTrackingRestart);
  if(S.cameraOn&&(S.trackingOn||S.trackingBusy||S.handWorker)) stopTracking({cancelled:true});
  if(restartTracking) await startTracking({config:S.handInferenceConfig});
  const cpuWorkerReady=!restartTracking||(!S.cameraOn)||(S.trackingOn&&!S.trackingBusy&&!S.trackingError&&S.handInferenceConfig.delegate==='CPU');
  const restoreDetail=$('#viewerAction')?.textContent||'MediaPipe CPU worker did not start.';
  let finalStatus,finalState;
  if(!cpuWorkerReady) {
    finalStatus=`CPU restore failed${restoreReason?` after ${restoreReason.failureLabel}: ${restoreReason.reason}`:''}. ${restoreDetail}`;
    finalState='cpu-restore-failed';
  } else if(restoreReason) {
    const cause=`${restoreReason.failureLabel}: ${restoreReason.reason}`;
    finalStatus=S.cameraOn&&S.trackingOn
      ?`CPU restored after ${cause}.`
      :`CPU selected after ${cause}; ${S.cameraOn?'tracking is off':'camera is off, and tracking will use CPU when started'}.`;
    finalState='cpu-restored';
  } else if(S.cameraOn&&S.trackingOn) {
    finalStatus='CPU restored and tracking is active.';
    finalState='cpu-restored';
  } else {
    finalStatus=`CPU selected for the next tracking start. ${S.cameraOn?'Tracking is off.':'Camera is off.'}`;
    finalState='cpu-selected';
  }
  setHandGpuTrialStatus(finalStatus,finalState);
  updateCursorTestPanel(); updateHandInferenceReadout();
}

async function setHandTrackingHandCount(value) {
  if(S.handBenchmark?.active||S.handGpuTrial?.active||S.trackingBusy) {
    updateHandInferenceReadout();
    return false;
  }
  const numHands=Number(value)===1?1:2;
  const previous=normalizeHandTrackingConfig(S.handInferenceConfig);
  if(previous.numHands===numHands)return true;
  const next=persistHandInferenceConfig({...previous,numHands});
  S.handInferenceConfig=next;
  const restartTracking=S.cameraOn&&(S.trackingOn||Boolean(S.handWorker));
  if(restartTracking) {
    stopTracking({cancelled:true});
    await startTracking({config:next});
    if(!S.trackingOn||S.trackingError) {
      const failure=$('#viewerAction')?.textContent||'The selected hand-count worker did not start.';
      S.handInferenceConfig=persistHandInferenceConfig(previous);
      if(S.cameraOn)await startTracking({config:previous});
      if(S.trackingError) {
        const cpuFallback=persistHandInferenceConfig({profileId:'640x480',delegate:'CPU',numHands:2});
        S.handInferenceConfig=cpuFallback;
        await startTracking({config:cpuFallback});
        setHandBenchmarkStatus(S.trackingOn
          ?`Hand-count change failed: ${failure} Restored the 640 × 480 CPU two-hand fallback.`
          :`Hand-count change failed: ${failure} The CPU fallback also failed: ${$('#viewerAction')?.textContent||'worker did not start'}`);
      } else {
        setHandBenchmarkStatus(`Hand-count change failed: ${failure} Previous tracking configuration restored.`);
      }
      updateHandInferenceReadout();
      return false;
    }
  }
  setHandBenchmarkStatus(numHands===1
    ?`Single-hand demo selected${S.trackingOn?' and active':''}; two-hand gestures remain available by switching back.`
    :`Two-hand tracking selected${S.trackingOn?' and active':''}.`);
  updateCursorTestPanel(); updateHandInferenceReadout();
  return true;
}

function applyHandTrackingResult(message,generation) {
  if (generation!==S.trackingGeneration || !S.cameraOn || !S.trackingOn || !isNewerTrackingSequence(message.sequence,S.lastAppliedHandFrame)) return;
  S.lastAppliedHandFrame=message.sequence;
  const receivedAt=performance.now();
  S.lastInferenceMs=Number.isFinite(message.inferenceMs)?message.inferenceMs:null;
  S.lastInferenceDelegate=message.delegate==='GPU'?'GPU':'CPU';
  S.lastInferenceInputWidth=message.inputWidth||0; S.lastInferenceInputHeight=message.inputHeight||0;
  if(Number.isFinite(S.lastInferenceMs))S.handInferenceTimes.push({at:receivedAt,ms:S.lastInferenceMs});
  while(S.handInferenceTimes.length&&receivedAt-S.handInferenceTimes[0].at>10000)S.handInferenceTimes.shift();
  S.lastInferenceRoundTripMs=Number.isFinite(S.lastInferenceStartedAt)?Math.max(0,receivedAt-S.lastInferenceStartedAt):null;
  S.handResultTimes.push(receivedAt); while(S.handResultTimes.length&&receivedAt-S.handResultTimes[0]>1000)S.handResultTimes.shift();
  S.handInferenceHz=S.handResultTimes.length;
  const capture=message.cursorCapture;
  const timing=cursorDiagnosticsActive()||S.handBenchmark?.active?{
    frameGapMs:capture?.frameGapMs,
    frameToResultMs:capture?receivedAt-capture.frameObservedAt:null,
    videoAgeMs:capture?Math.max(0,($('#cameraVideo').currentTime-capture.frameVideoTime)*1000):null,
    bitmapMs:capture?.bitmapMs,
    inferenceMs:S.lastInferenceMs,
    workerDeliveryMs:capture&&Number.isFinite(message.workerFinishedAt)&&Number.isFinite(message.workerStartedAt)
      ?Math.max(0,performance.timeOrigin+receivedAt-message.workerFinishedAt)
      :capture&&Number.isFinite(S.lastInferenceMs)?Math.max(0,receivedAt-capture.postedAt-S.lastInferenceMs):null,
    workerQueueMs:capture&&Number.isFinite(message.workerStartedAt)?Math.max(0,message.workerStartedAt-capture.postedAtAbsolute):null
  }:null;
  const landmarkStarted=timing?performance.now():0;
  try {
    const video=$('#cameraVideo');
    const result={landmarks:message.landmarks||[],handedness:message.handedness||[]};
    const hands=result.landmarks;
    if(message.numHands!==S.handInferenceConfig.numHands)throw new Error(`The worker returned a ${message.numHands||'unknown'}-hand configuration while ${S.handInferenceConfig.numHands} was selected.`);
    if (hands.length>S.handInferenceConfig.numHands) throw new Error(`The tracker returned ${hands.length} hands; the configured limit is ${S.handInferenceConfig.numHands}.`);
    if (hands.some(hand=>hand.length!==21)) throw new Error('The tracker returned an incomplete hand landmark set.');
    S.lastLandmarks=hands;
    const orderedHands=choosePrimaryHand(result,hands);
    if(timing)timing.landmarkMs=performance.now()-landmarkStarted;
    const indexTip=S.primaryHand?.[8]||null;
    const rawCursorMode=CURSOR_TEST_ACTIVE&&S.cursorTestMode==='raw';
    let cursorTip=null;
    if(rawCursorMode) {
      handCursorFilter.reset(); S.filteredCursorLandmark=null; cursorTip=indexTip;
    } else if(indexTip) {
      cursorTip=handCursorFilter.filter(indexTip,Number.isFinite(message.timestamp)?message.timestamp:receivedAt)||indexTip;
      S.filteredCursorLandmark={x:cursorTip.x,y:cursorTip.y,z:cursorTip.z||0};
    } else S.filteredCursorLandmark=null;
    const frame={generation,sequence:message.sequence,result,hands,orderedHands,indexTip,cursorTip,receivedAt,frameObservedAt:capture?.frameObservedAt,timing,mapped:null};
    if(rawCursorMode) {
      const viewportStarted=performance.now();
      frame.mapped=updateViewportHandCursor(indexTip,{updateDebug:false,deferRaycast:true,timing});
      recordLiveHandResultAge(capture);
      if(timing) {
        timing.viewportCursorMs=performance.now()-viewportStarted;
        const displayAt=performance.now();
        recordDisplayedResultAge(timing,capture,displayAt);
        timing.resultHandlerMs=displayAt-receivedAt;
      }
      recordHandBenchmarkFrame(message,hands.length,timing,Boolean(frame.mapped&&indexTip),Boolean(frame.mapped?.cursorChanged));
      S.cursorTestSource=indexTip?'live':'none';
      recordCursorTimingSample(timing||{});
      S.handInferencePending=false;
      if(generation===S.trackingGeneration&&S.cameraOn&&S.trackingOn) {
        const elapsed=performance.now()-S.lastInferenceStartedAt;
        scheduleTrackingFrame(generation,Math.max(0,HAND_INFERENCE_INTERVAL_MS-elapsed));
      }
      updateCursorTestPanel();
      updateHandInferenceReadout();
      return;
    }
    // Commit the viewport ring before optional preview and diagnostic work.
    const viewportStarted=timing?performance.now():0;
    frame.mapped=updateViewportHandCursor(cursorTip,{updateDebug:false,deferRaycast:true,timing});
    recordLiveHandResultAge(capture);
    if(timing)timing.viewportCursorMs=performance.now()-viewportStarted;
    if(timing)recordDisplayedResultAge(timing,capture);
    const previewStarted=timing?performance.now():0;
    updateHandCursor(cursorTip);
    if(timing)timing.previewCursorMs=performance.now()-previewStarted;
    if(timing)timing.resultHandlerMs=performance.now()-receivedAt;
    if(recordHandGpuTrialFrame(message,hands.length,Boolean(frame.mapped&&indexTip),Boolean(frame.mapped?.cursorChanged)))return;
    recordHandBenchmarkFrame(message,hands.length,timing,Boolean(frame.mapped&&indexTip),Boolean(frame.mapped?.cursorChanged));
    updateHandInferenceReadout();
    if(document.hidden) {
      finishHandTrackingResult(frame);
      return;
    }
    S.pendingHandResultFrame=frame;
    if(renderRaf===null)schedulePendingHandResultAfterRender();
  } catch (error) {
    S.handInferencePending=false;
    handleTrackingFailure(error,generation);
  }
}

function finishHandTrackingResult(frame) {
  if(!cursorFrameIsCurrent(frame,S.trackingGeneration,S.lastAppliedHandFrame)||!S.cameraOn||!S.trackingOn)return;
  try {
    const video=$('#cameraVideo');
    if(video.videoWidth!==S.lastHandFrameWidth||video.videoHeight!==S.lastHandFrameHeight) {
      S.lastHandFrameWidth=video.videoWidth; S.lastHandFrameHeight=video.videoHeight;
      engine?.setFrameSize(video.videoWidth,video.videoHeight);
    }
    setHandSummary(frame.result,frame.hands);
    const processStarted=performance.now();
    if(frame.indexTip) {
      if(frame.mapped)raycastViewportHandCursor(frame.mapped,{updateDebug:false,timing:frame.timing});
      setHandStatus(frame.hands.length>1?'TWO HANDS DETECTED':'HAND DETECTED',true);
      const gestureStarted=performance.now();
      engine.process(frame.orderedHands,performance.now());
      if(frame.timing)frame.timing.gestureMs=performance.now()-gestureStarted;
    } else if(frame.hands.length) {
      setHandStatus('PRIMARY HAND NOT VISIBLE',true);
      engine.process([],performance.now()); setText('#trackState','PRIMARY HAND NOT VISIBLE');
      setText('#trackGesture','NONE'); setText('#topGesture','NONE'); setAction('Waiting for the selected primary hand to return');
      if(frame.timing)frame.timing.gestureMs=performance.now()-processStarted;
    } else {
      setHandStatus('TRACKING ACTIVE',true);
      engine.process([],performance.now()); setText('#trackState','SEARCHING FOR HAND');
      setText('#trackGesture','NONE'); setText('#topGesture','NONE'); setAction('Tracking live camera frames; show a hand');
      if(frame.timing)frame.timing.gestureMs=performance.now()-processStarted;
    }
    S.lastGestureProcessMs=performance.now()-processStarted;
    const skeletonStarted=frame.timing?performance.now():0;
    drawHandSkeleton(frame.hands);
    if(frame.timing)frame.timing.skeletonMs=performance.now()-skeletonStarted;
  } catch (error) {
    S.handInferencePending=false;
    handleTrackingFailure(error,frame.generation);
    return;
  }
  if(frame.timing) {
    const finishedAt=performance.now();
    frame.timing.resultToFinishMs=finishedAt-frame.receivedAt;
    frame.timing.renderToFinishMs=Number.isFinite(frame.timing.renderedAt)
      ?finishedAt-frame.timing.renderedAt:null;
  }
  S.handInferencePending=false;
  if(frame.timing)recordCursorTimingSample(frame.timing);
  if (frame.generation===S.trackingGeneration&&S.cameraOn&&S.trackingOn) {
    const elapsed=performance.now()-S.lastInferenceStartedAt;
    scheduleTrackingFrame(frame.generation,Math.max(0,HAND_INFERENCE_INTERVAL_MS-elapsed));
  }
}

function terminateHandTrackingWorker() {
  if(S.trackingResultTimer!==null)clearTimeout(S.trackingResultTimer);
  S.pendingHandResultFrame=null; S.trackingResultTimer=null;
  const worker=S.handWorker; S.handWorker=null;
  if (worker) {
    worker.onmessage=null; worker.onerror=null;
    try { worker.postMessage({type:'close'}); } catch {}
    worker.terminate();
  }
  S.handInferencePending=false;
}

function handleTrackingFailure(error,generation) {
  if (generation!==S.trackingGeneration) return;
  const gpuTrial=S.handGpuTrial?.active&&S.handGpuTrial.generation===generation?S.handGpuTrial:null;
  console.error('Hand tracking failed:',error);
  S.trackingGeneration++; S.trackingBusy=false; S.trackingOn=false; S.trackingError=true;
  if (S.trackingTimer!==null) clearTimeout(S.trackingTimer);
  S.trackingTimer=null; terminateHandTrackingWorker();
  S.lastLandmarks=[]; S.primaryHand=null; stopMechanismRun(); releaseComponent();
  updateViewportHandCursor(null); updateHandCursor(null); drawHandSkeleton([]);
  setModelStatus('ERROR'); setHandStatus('TRACKING ERROR');
  setText('#trackState','TRACKING ERROR'); setText('#trackGesture','NONE'); setText('#topGesture','NONE');
  setText('#handCount','0'); setText('#landmarkCount','0'); setText('#handIdentity','\u2014');
  const trackingMessage=`Hand tracking stopped: ${(error?.message||String(error)).slice(0,180)}`;
  setAction(trackingMessage); updateCameraControls();
  if (learningSession) setPracticeFeedback(`${trackingMessage} Choose Retry to start tracking again.`,'error');
  if(gpuTrial)void failHandGpuTrial(gpuTrial,`GPU tracking failed: ${(error?.message||String(error)).slice(0,180)}.`,'detection');
}

function stopTracking({cancelled = false} = {}) {
  const gpuTrial=S.handGpuTrial;
  if(gpuTrial?.active) {
    gpuTrial.active=false; clearTimeout(gpuTrial.watchdog); gpuTrial.watchdog=null; S.handGpuTrial=null;
    S.handInferenceConfig=normalizeHandTrackingConfig({profileId:'640x480',delegate:'CPU'});
    setHandGpuTrialStatus('GPU trial stopped by user. 640 × 480 CPU is selected for the next tracking start; tracking is off.','cpu-selected');
  }
  S.trackingGeneration++; S.trackingOn = false; S.trackingBusy = false; S.trackingError = false;
  if (S.trackingTimer!==null) clearTimeout(S.trackingTimer);
  S.trackingTimer=null;
  S.handWorkerInitReject?.(new Error('Hand tracking initialization was cancelled.'));
  S.handWorkerInitReject=null; terminateHandTrackingWorker();
  S.lastVideoTime = -1; S.lastFrameObservedAt=null; S.lastLandmarks = []; S.primaryHand = null; S.primaryHandedness = null; S.primaryHandIndex = 0; S.smoothedCursor = null;
  S.filteredCursorLandmark=null; handCursorFilter.reset(); S.handCursorSensitivityPivot=null;
  releaseComponent({announce:false}); engine?.process([], performance.now()); updateViewportHandCursor(null); updateHandCursor(null); drawHandSkeleton([]);
  setText('#handCount', '0'); setText('#landmarkCount', '0'); setText('#handIdentity', '\u2014'); setModelStatus('NOT LOADED');
  setHandStatus(S.cameraOn ? 'CAMERA LIVE / TRACKING OFF' : 'CAMERA OFF', S.cameraOn);
  setText('#trackState', S.cameraOn ? 'CAMERA READY' : 'DISABLED');
  setText('#trackGesture', 'NONE'); setText('#topGesture', S.cameraOn ? 'NONE' : 'CAMERA OFF');
  setAction(cancelled ? 'Hand tracking load cancelled; camera preview remains live' : S.cameraOn ? 'Hand tracking stopped; camera preview remains live' : 'Camera and hand tracking stopped');
  updateCameraControls();
}

function stopCamera() {
  S.cameraGeneration++; S.cameraBusy = false; S.cameraOn = false;
  const stream = S.stream; S.stream = null; stream?.getTracks().forEach(track => track.stop());
  const video = $('#cameraVideo'); stopCursorVideoFrameTelemetry(video); video.pause(); video.srcObject = null;
  stopTracking(); setCameraLabel('CAMERA OFF', 'off'); setHandStatus('CAMERA OFF');
  setText('#trackState', 'DISABLED'); setText('#trackGesture', 'NONE'); setText('#topGesture', 'CAMERA OFF');
  setAction('Camera disabled'); updateCameraControls(); updateMetrics();
}

async function requestCameraStream() {
  let expired = false;
  const constraints = {video: {facingMode: {ideal: 'user'}, width: {ideal: 640, max: 1280}, height: {ideal: 480, max: 720}, frameRate: {ideal: 30, max: 30}}, audio: false};
  const request = navigator.mediaDevices.getUserMedia(constraints).catch(error => {
    if (error?.name === 'OverconstrainedError') return navigator.mediaDevices.getUserMedia({video: true, audio: false});
    throw error;
  });
  request.then(stream => { if (expired) stream.getTracks().forEach(track => track.stop()); }).catch(() => {});
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => { expired = true; reject(new Error('CAMERA_PERMISSION_TIMEOUT')); }, 30000);
  });
  try { return await Promise.race([request, timeout]); } finally { clearTimeout(timer); }
}

function waitForVideoReady(video, timeoutMs = 10000) {
  if (video.readyState >= 2 && video.videoWidth > 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    let timer;
    const finish = (callback, value) => {
      clearTimeout(timer); video.removeEventListener('loadeddata', check); video.removeEventListener('resize', check); video.removeEventListener('error', fail);
      callback(value);
    };
    const check = () => { if (video.readyState >= 2 && video.videoWidth > 0) finish(resolve); };
    const fail = () => finish(reject, new Error('The webcam opened but did not provide a video frame.'));
    timer = setTimeout(() => finish(reject, new Error('The webcam did not provide a video frame within 10 seconds.')), timeoutMs);
    video.addEventListener('loadeddata', check); video.addEventListener('resize', check); video.addEventListener('error', fail);
    check();
  });
}

async function startCamera({startTracking: beginTracking = false} = {}) {
  if (S.cameraBusy || S.cameraOn) return false;
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    const message = 'Camera access requires localhost or HTTPS in a browser that supports getUserMedia.';
    setCameraLabel('CAMERA UNAVAILABLE', 'warn'); setHandStatus('CAMERA UNAVAILABLE');
    setText('#trackState', 'CAMERA UNAVAILABLE'); setAction(message); return false;
  }
  const attempt = ++S.cameraGeneration;
  S.cameraBusy = true; setCameraLabel('REQUESTING PERMISSION', 'warn');
  setHandStatus('REQUESTING CAMERA PERMISSION'); setText('#trackState', 'REQUESTING PERMISSION');
  setAction('Allow camera access in the browser prompt. This request times out after 30 seconds.');
  updateCameraControls();
  try {
    const stream = await requestCameraStream();
    if (attempt !== S.cameraGeneration) { stream.getTracks().forEach(track => track.stop()); return false; }
    S.stream = stream;
    const video = $('#cameraVideo'); video.srcObject = stream;
    await video.play(); await waitForVideoReady(video);
    if (attempt !== S.cameraGeneration) { stream.getTracks().forEach(track => track.stop()); return false; }
    S.cameraOn = true; S.cameraBusy = false; S.lastVideoTime = -1; S.lastFrameObservedAt=null;
    startCursorVideoFrameTelemetry(video);
    setCameraLabel('CAMERA LIVE', 'on'); setHandStatus('CAMERA LIVE', true);
    drawHandSkeleton([]); updateMetrics();
    if (beginTracking) await startTracking();
    else {
      setModelStatus('NOT LOADED'); setText('#trackState', 'CAMERA READY'); setText('#trackGesture', 'NONE');
      setText('#topGesture', 'NONE'); setAction('Live camera preview ready; enable hand tracking when ready');
    }
    updateCameraControls(); return true;
  } catch (error) {
    if (attempt !== S.cameraGeneration) { S.stream?.getTracks().forEach(track => track.stop()); return false; }
    console.error('Camera startup failed:', error); S.stream?.getTracks().forEach(track => track.stop()); S.stream = null;
    const video = $('#cameraVideo'); video.pause(); video.srcObject = null;
    S.cameraOn = false; S.cameraBusy = false; drawHandSkeleton([]); updateMetrics();
    const name = error?.name;
    if (error?.message === 'CAMERA_PERMISSION_TIMEOUT') {
      setCameraLabel('PERMISSION TIMEOUT', 'warn'); setHandStatus('PERMISSION TIMEOUT'); setText('#trackState', 'PERMISSION TIMEOUT');
      setAction('No camera permission response arrived. You can retry when ready.');
    } else if (['NotAllowedError', 'PermissionDeniedError', 'SecurityError'].includes(name)) {
      setCameraLabel('PERMISSION DENIED', 'warn'); setHandStatus('PERMISSION DENIED'); setText('#trackState', 'PERMISSION DENIED');
      setAction('Camera permission was denied. Allow camera access in browser site settings and retry.');
    } else if (['NotFoundError', 'DevicesNotFoundError'].includes(name)) {
      setCameraLabel('NO CAMERA FOUND', 'warn'); setHandStatus('NO CAMERA FOUND'); setText('#trackState', 'CAMERA UNAVAILABLE');
      setAction('No webcam was found. Connect or enable a camera and retry.');
    } else if (['NotReadableError', 'AbortError'].includes(name)) {
      setCameraLabel('CAMERA IN USE', 'warn'); setHandStatus('CAMERA IN USE'); setText('#trackState', 'CAMERA UNAVAILABLE');
      setAction('The webcam could not be read. Close other camera apps and retry.');
    } else {
      setCameraLabel('CAMERA ERROR', 'warn'); setHandStatus('CAMERA ERROR'); setText('#trackState', 'CAMERA ERROR');
      setAction(`Camera could not start: ${(error?.message || String(error)).slice(0, 140)}`);
    }
    setText('#trackGesture', 'NONE'); setText('#topGesture', 'NONE'); updateCameraControls(); return false;
  }
}

async function toggleCamera() {
  if (S.cameraBusy) return;
  if (S.cameraOn) stopCamera(); else await startCamera();
}

async function toggleHandTracking() {
  if (S.cameraBusy) return;
  if (S.trackingBusy) { stopTracking({cancelled: true}); return; }
  if (S.trackingOn) { stopTracking(); return; }
  if (S.cameraOn) await startTracking(); else await startCamera({startTracking: true});
}

async function restartCamera() {
  if (!S.cameraOn || S.cameraBusy) return;
  const resumeTracking = S.trackingOn || S.trackingBusy || S.trackingError;
  stopCamera(); await startCamera({startTracking: resumeTracking});
}

function setPracticeFeedback(message, state = '') {
  const feedback = $('#practiceFeedback');
  if (feedback) {
    feedback.textContent = message;
    feedback.classList.toggle('success', state === 'success');
    feedback.classList.toggle('error', state === 'error');
  }
  const studioFeedback=$('#studioPracticeFeedback');
  if (studioFeedback) {
    studioFeedback.textContent=message;
    studioFeedback.classList.toggle('success',state==='success');
    studioFeedback.classList.toggle('error',state==='error');
  }
}

function showSharedHandPreview(destination = 'home') {
  const shared = $('#handPreviewHome');
  const mount=destination==='practice' || destination==='learn' ? $('#practicePreviewMount')
    : destination==='studio' ? $('#gestureStudioPreviewMount') : $('#handPreviewSlot');
  if (mount) mount.appendChild(shared);
  if (S.cameraOn) drawHandSkeleton(S.lastLandmarks);
}

function refreshGestureLessonStatuses() {
  for (const status of $$('[data-gesture-status]')) {
    const card=status.closest('.lesson-card,.gesture-studio-card');
    const button=card?.querySelector('[data-practice],[data-gesture-practice]');
    const gesture=catalogGestureName(button?.dataset.practice || button?.dataset.gesturePractice || status.dataset.gestureStatus);
    if (!gesture || !status) continue;
    const enabled = S.verifiedGestureActions.has(gesture);
    const allowed=S.gestureSettings.enabledGestures[gesture]!==false;
    if (button) { button.disabled=!allowed; button.textContent=enabled?'Practice live · action observed':'Practice live'; }
    status.classList.toggle('ready', enabled);
    status.classList.toggle('pending', !enabled);
    status.textContent = enabled ? 'LIVE ACTION OBSERVED' : 'NOT OBSERVED';
  }
  const verified = S.verifiedGestureActions.size;
  setText('#verifiedGestureCount', String(verified));
  setText('#pendingGestureCount', String(Math.max(0,LEARNABLE_GESTURES.length - verified)));
  setText('#verifiedGestureLabel', verified === 1 ? 'gesture available for practice' : 'gestures available for practice');
  $('#verifiedGestureDot')?.classList.toggle('ready', verified > 0);
  $('#verifiedGestureDot')?.classList.toggle('pending', verified === 0);
  const challengeButton = $('#startGestureTest');
  if (challengeButton) challengeButton.disabled = verified === 0;
}

function verifyGestureActionFromLiveFrame(update) {
  const observed=update.stableGesture || (update.actionApplied===true && update.detectedGesture==='OPEN PALM' ? 'OPEN PALM' : '');
  const gesture = catalogGestureName(observed);
  if (!LEARNABLE_GESTURES.includes(gesture) || update.actionApplied !== true) return;
  if (S.verifiedGestureActions.has(gesture)) return;
  S.verifiedGestureActions.add(gesture);
  refreshGestureLessonStatuses();
}

function beginGestureLearning(target, type = 'practice') {
  target=catalogGestureName(target);
  if (!LEARNABLE_GESTURES.includes(target) || S.gestureSettings.enabledGestures[target]===false) return;
  if ($('.nav-item.active')?.dataset.mode!=='Gestures') setDashboardSection('Gestures');
  const ownsCamera = Boolean(learningSession?.ownsCamera || (!S.cameraOn && !S.cameraBusy));
  const ownsTracking = Boolean(learningSession?.ownsTracking || (S.cameraOn && !S.trackingOn && !S.trackingBusy));
  learningSession = {type, target, stableSince: 0, actionObserved: false, completed: false, score: 0, round: 0, total: type === 'test' ? 5 : 1, ownsCamera, ownsTracking, nonTargetActivations:0,lastNonTargetKey:''};
  $('#practiceCard').hidden = false;
  $('#practiceTitle').textContent = type === 'test' ? 'Gesture challenge' : `${GESTURE_DISPLAY_NAMES[target]} practice`;
  $('#studioPracticeCard').hidden=false;
  setText('#studioPracticeTitle',type==='test'?'GESTURE CHALLENGE':'GESTURE PRACTICE');
  setText('#studioPracticeTarget',GESTURE_DISPLAY_NAMES[target]||target);
  $('#practiceExpected').textContent = target;
  $('#practiceActual').textContent = S.primaryHand ? 'Detecting…' : 'NO HAND';
  setPracticeFeedback('Hold the requested hand pose steady for a moment.');
  showSharedHandPreview('studio');
  if (type === 'test') updateChallengeDisplay();
  void ensureLearningTracking();
}

async function ensureLearningTracking() {
  if (!learningSession) return;
  if (S.trackingOn) {
    setPracticeFeedback('Tracking is live. Show the expected pose in the preview.');
    return;
  }
  if (S.trackingBusy) {
    setPracticeFeedback('MediaPipe is loading. Keep this panel open while it finishes.');
    return;
  }
  if (S.cameraBusy) {
    setPracticeFeedback('The camera is already starting. Retry after its status changes.');
    return;
  }
  if (S.cameraOn) await startTracking();
  else await startCamera({startTracking: true});
  if (!learningSession) return;
  if (S.trackingError) setPracticeFeedback('Hand tracking could not start. Check the camera and model status, then choose Retry.', 'error');
  else if (!S.cameraOn && !S.cameraBusy) setPracticeFeedback(`Camera unavailable: ${S.cameraStatus}. Check browser permission, then choose Retry.`, 'error');
  else if (S.cameraOn && !S.trackingOn && !S.trackingBusy) setPracticeFeedback('Camera is live. Choose Retry to load hand tracking.');
}

function updateChallengeDisplay() {
  if (!learningSession || learningSession.type !== 'test') return;
  const {score, round, total, target, completed} = learningSession;
  const done = completed ? total : round;
  $('#challengeProgressText').textContent = `${done} / ${total} complete`;
  $('#challengeScore').textContent = `Score ${score}`;
  $('#challengeProgressBar').style.width = `${(done / total) * 100}%`;
  $('#challengePrompt').textContent = completed
    ? `Challenge complete — ${score} of ${total} poses were verified by live tracking.`
    : `Round ${round + 1} of ${total}: show ${GESTURE_DISPLAY_NAMES[target]}.`;
  $('#startGestureTest').textContent = completed ? 'Play again' : round ? 'Restart challenge' : 'Start 5-round test';
}

function updateLearningFromDetector(update) {
  if (!learningSession) return;
  const actual = !S.primaryHand || !S.lastLandmarks.length ? 'NO HAND' : update.detectedGesture || 'NO GESTURE';
  const detected=catalogGestureName(update.stableGesture || update.detectedGesture || update.gesture);
  $('#practiceActual').textContent = actual === 'NO HAND' ? actual : detected || 'NO GESTURE';
  if (learningSession.completed) return;
  if (!S.trackingOn) {
    learningSession.stableSince = 0;
    setPracticeFeedback(S.cameraOn ? 'Tracking is off. Enable hand tracking to continue.' : 'Camera is off. Start the camera to continue.', 'error');
    return;
  }
  if (detected !== learningSession.target) {
    learningSession.stableSince = 0;
    const guidance = actual === 'NO HAND' ? 'Move your hand into the camera preview.'
      : catalogGestureName(update.detectedGesture) === learningSession.target ? `Hold ${GESTURE_DISPLAY_NAMES[learningSession.target]} steady until it is confirmed.`
      : actual === 'NO GESTURE' ? (learningSession.target === 'PINCH' ? 'Touch your thumb tip to your index fingertip.' : `Try the hand pose shown on the ${GESTURE_DISPLAY_NAMES[learningSession.target]} card.`)
      : `Detected ${GESTURE_DISPLAY_NAMES[detected] || detected}. Try ${GESTURE_DISPLAY_NAMES[learningSession.target]}.`;
    setPracticeFeedback(guidance);
    return;
  }
  if (update.actionApplied === true) learningSession.actionObserved = true;
  if (!learningSession.actionObserved) {
    learningSession.stableSince = 0;
    setPracticeFeedback(GESTURE_ACTION_GUIDANCE[learningSession.target]);
    return;
  }
  const now = performance.now();
  learningSession.stableSince ||= now;
  const held = now - learningSession.stableSince;
  if (held < 700) {
    setPracticeFeedback(`Good — keep ${GESTURE_DISPLAY_NAMES[learningSession.target]} steady…`);
    return;
  }
  learningSession.completed = learningSession.type !== 'test';
  if (learningSession.type === 'practice') {
    setPracticeFeedback(`Recognized ${learningSession.target} from live landmarks. Nice work!`, 'success');
    return;
  }
  learningSession.score++;
  learningSession.round++;
  learningSession.completed = learningSession.round >= learningSession.total;
  updateChallengeDisplay();
  if (learningSession.completed) {
    setPracticeFeedback(`Challenge complete: ${learningSession.score} of ${learningSession.total} gestures were verified.`, 'success');
    return;
  }
  const verified = LEARNABLE_GESTURES.filter(gesture => S.verifiedGestureActions.has(gesture));
  learningSession.target = verified[Math.floor(Math.random() * verified.length)];
  learningSession.actionObserved = false;
  learningSession.stableSince = 0;
  $('#practiceExpected').textContent = learningSession.target;
  updateChallengeDisplay();
  setPracticeFeedback(`Verified. Now hold ${learningSession.target} for the next round.`, 'success');
}

function exitGestureLearning() {
  const session = learningSession;
  learningSession = null;
  $('#practiceCard').hidden = true;
  $('#studioPracticeCard').hidden=true;
  setPracticeFeedback('');
  if (session?.ownsCamera && (S.cameraOn || S.cameraBusy)) stopCamera();
  else if (session?.ownsTracking && (S.trackingOn || S.trackingBusy)) stopTracking();
}

function retryGestureLearning() {
  if (!learningSession) return;
  const session = learningSession;
  const target = session.target;
  const type = session.type;
  beginGestureLearning(target, type);
  if (type === 'test') {
    learningSession.score = 0;
    learningSession.round = 0;
    updateChallengeDisplay();
  }
}

function explainGestureActionFailure(command,payload,error=null) {
  if (error) return `${command} failed: ${error.message||String(error)}`;
  if (!actions?.[command]) return `No handler is registered for ${command}.`;
  if (command==='PINCH') {
    if (!S.modelRoot) return 'No component under pointer: load an assembly before pinch selection.';
    if (!S.lastHandViewport) return 'Pinch selection failed: the index fingertip has no current viewport coordinate.';
    if (!S.lastRaycastHit || !S.lastRaycastComponentId) return 'No registered component under pointer: move the index cursor onto a visible part.';
    const record=S.componentById.get(S.lastRaycastComponentId);
    if (S.assemblyMode==='practice' && record && !isTrainingComponentAllowed(record.id)) return trainingSelectionBlockMessage(record.id);
    return 'Component was hit but grabbing did not start; check the camera view and the part interaction guide.';
  }
  if (command==='PINCH_MOVE') return S.handMove ? 'Hand movement did not intersect the drag plane; keep the hand visible and move more slowly.' : S.lastPinchSelectionFailure || 'No component is grabbed; pinch the active component before moving your hand.';
  if (command==='PINCH_END' || command==='OPEN PALM') return 'No active component drag or mechanism run was available to release.';
  if (command==='THUMBS UP' || command==='DOUBLE PINCH') {
    if (!S.modelRoot) return 'No loaded assembly is available to confirm.';
    if (S.assemblyMode!=='practice') return S.selectedId ? 'The current selection could not be confirmed.' : 'No component is selected; point at or pinch a component first.';
    const id=$('#practiceComponentSelect')?.value;
    if (!id) return 'No active practice component is selected.';
    if (!isTrainingComponentAllowed(id)) return trainingSelectionBlockMessage(id);
    const record=S.componentById.get(id);
    const step=S.trainingSteps[S.assemblyStepIndex];
    if (!record || !step) return 'No active assembly step is available to confirm.';
    const target=getTrainingTargetPosition(record);
    const positionError=record.object.position.distanceTo(target);
    const angleError=practiceOrientationError(record,interactionForPractice(record,step));
    const tolerance=ASSEMBLY_TRAINING[S.assemblyId]?.toleranceMm||2;
    return `Placement rejected: ${record.name} is ${positionError.toFixed(1)} mm and ${angleError.toFixed(1)} degrees from its target (limits ${tolerance} mm / 5 degrees).`;
  }
  if (command==='FIST_ROTATE') return 'Assembly rotation is unavailable because no movable assembly is selected or the current mode blocks rotation.';
  if (command==='TWO_FINGER_PAN') return 'Camera pan did not run; the camera or orbit controls are unavailable.';
  if (command==='FREE_360_ORBIT') return 'Camera orbit did not run; the camera or orbit controls are unavailable.';
  if (command==='FINGER_SLIDE' || command==='MOVE UP' || command==='MOVE DOWN') return 'Unsupported operation for this component: select a part with an available sliding controller.';
  if (command==='CIRCULAR_MECHANICAL_INPUT' || command==='ROTATE LEFT' || command==='ROTATE RIGHT') return 'Unsupported operation for this component: select an assembly with a rotary mechanism.';
  if (command==='POINTING' || command==='HOLD POINTING') return 'No registered component under pointer; move the fingertip cursor over a visible part.';
  if (command==='TWO OPEN PALMS') return 'Camera reset is unavailable because the saved view is missing.';
  return `${command} was recognized, but its action is unavailable in the current model or mode.`;
}

function dispatchGestureAction(command, payload, continuous=false) {
  if(command==='PINCH') beginPinchSelectionTrace(payload);
  const before=S.lastActionMessage;
  const handler=actions[command];
  let result=false, error=null;
  try { result=typeof handler==='function' ? handler(payload) : false; }
  catch (caught) { error=caught; }
  const applied=result===true;
  if (!applied && S.lastActionMessage===before) setAction(explainGestureActionFailure(command,payload,error));
  const detail=S.lastActionMessage!==before ? S.lastActionMessage : applied?'Action ran successfully':explainGestureActionFailure(command,payload,error);
  if(command==='PINCH')tracePinchInteraction('SELECTION_RESULT',{applied,stage:S.selectionTrace?.stage||'unknown',reason:S.selectionTrace?.reason||detail,recordId:S.handMove?.recordId||null});
  if(command==='PINCH'&&S.selectionTrace) {
    const trace=S.selectionTrace;
    trace.dispatchApplied=applied; trace.actionDetail=detail;
    if(error) { trace.stage='SELECTION_HANDLER_THROWN'; trace.reason=error.message||String(error); }
    else if(!trace.handlerEntered) { trace.stage='SELECTION_HANDLER_NOT_ENTERED'; trace.reason=handler?'PINCH handler returned without entering selectAt':'No PINCH handler is registered'; }
    trace.selectedOccurrenceId=S.selectedId||null; trace.dragOccurrenceId=S.handMove?.recordId||null;
    if(DEBUG_LOGGING_ENABLED) console.info('[BREAK2LEARN PINCH selection trace]',JSON.parse(JSON.stringify(trace)));
  }
  S.lastGestureAction={
    name:command,
    status:applied?'APPLIED':continuous && command!=='PINCH_MOVE'?'NO EFFECT':'FAILED',
    detail,
    time:performance.now()
  };
  updateInteractionDebug();
  return applied;
}

function setupGestures() {
  engine = new GestureEngine({
    ...S.gestureSettings, cooldown:S.cooldown, sensitivity:S.sensitivity, smoothing:S.smoothing,
    onInteractionTrace:traceGestureInteraction,
    onUpdate: update => {
      const gesture=update.gesture==='NO HAND'?'NONE':update.gesture;
      setText('#trackState',update.state); setText('#trackGesture',gesture); setText('#topGesture',gesture);
      if (update.actionApplied===false && update.stable && S.lastGestureAction?.status==='FAILED') {
        const message=`Recognized ${update.detectedGesture}; action failed: ${S.lastGestureAction.detail}`;
        setText('#trackAction',message); setText('#learningGestureAction',message);
      } else if (update.action) { setText('#trackAction',update.action); setText('#learningGestureAction',update.action); }
      updateGestureStudio(update); verifyGestureActionFromLiveFrame(update); updateLearningFromDetector(update); scheduleInteractionDebugUpdate();
    },
    onCommand: (command, position) => dispatchGestureAction(command,position),
    onContinuous: (command, data) => dispatchGestureAction(command,data,true)
  });
  actions = createGestureActions({selectAt, moveByHand, releaseComponent, rotateAssemblyByHand, panCameraByHand, setFreeOrbitActive, orbitCameraByHand, zoomCameraByGesture, confirmPlacement:confirmGesturePlacement, resetCameraView, inspectAt, inspectDetailedAt, swipeCamera, rotateMechanicalInput, moveSupportedSlider, startMechanismRun, stopMechanismRun, activateLearnMode:activateGestureLearnMode, requestHint:requestGestureHint, zoomScene});
}

function setupSettings() {
  renderGestureSettingControls('settingsControls'); syncGestureSettingControls();
  $('#settingsControls').addEventListener('input',updateGestureSettingFromControl);
  $('#settingsControls').addEventListener('change',updateGestureSettingFromControl);
  $('#resetGestureSettingsBottom').addEventListener('click',resetGestureSettings);
}

function setupGestureStudio() {
  renderGestureCatalog(); renderGestureHistory(); refreshGestureLessonStatuses();
  renderGestureSettingControls('studioCalibrationControls'); syncGestureSettingControls();
  $('#studioCalibrationControls').addEventListener('input',updateGestureSettingFromControl);
  $('#studioCalibrationControls').addEventListener('change',updateGestureSettingFromControl);
  $('#resetGestureSettings').addEventListener('click',resetGestureSettings);
  $('#gestureStudio').addEventListener('click',event=>{
    const sessionAction=event.target.closest('[data-gesture-session-action]')?.dataset.gestureSessionAction;
    if (sessionAction==='exit') { exitGestureLearning(); return; }
    if (sessionAction==='retry') { retryGestureLearning(); return; }
    const button=event.target.closest('[data-gesture-practice]');
    if (button && !button.disabled) beginGestureLearning(button.dataset.gesturePractice);
  });
  syncGestureSettingControls();
}
function setupTheme() {
  const root = document.documentElement; const button = $('#themeBtn');
  let mode = 'dark'; try { mode = localStorage.getItem('break2learn-v5-theme') || 'dark'; } catch {}
  const apply = value => {
    root.dataset.theme = value; button.textContent = value === 'dark' ? 'Light mode' : 'Dark mode';
    try { localStorage.setItem('break2learn-v5-theme', value); } catch {}
  };
  apply(mode); button.addEventListener('click', () => apply(root.dataset.theme === 'dark' ? 'light' : 'dark'));
}

async function setCursorTestMode(mode,autoStartNormalTracking=true) {
  if(!CURSOR_TEST_ACTIVE||!['mouse','raw','normal'].includes(mode))return false;
  const previous=S.cursorTestMode;
  if(previous===mode)return true;
  if(S.handBenchmark?.active)S.handBenchmark.cancelled=true;
  S.cursorPositionTimes.length=0;
  S.cursorTestMode=mode;
  S.cursorTestSource=mode==='mouse'?'mouse':'none';
  if(mode==='mouse') {
    if(S.cameraOn)stopCamera();
    $('#handRing').style.display='none'; $('#handRing').dataset.hit='false'; S.lastHandViewport=null; S.lastCursorPosition=null;
    setAction('Cursor test A: move the mouse over the 3D viewer');
  } else if(mode==='raw') {
    S.lastCursorPosition=null;
    $('#handRing').dataset.hit='false';
    if(previous==='normal'&&S.trackingOn) {
      releaseComponent({announce:false}); engine?.process([],performance.now());
    }
    if(S.trackingResultTimer!==null)clearTimeout(S.trackingResultTimer);
    S.trackingResultTimer=null; S.pendingHandResultFrame=null;
    S.handInferencePending=false;
    $('#handSkeleton').style.display='none'; $('#handCursor').style.display='none';
    setAction('Cursor test B: starting webcam and raw MediaPipe tracking');
    if(!S.cameraOn)await startCamera({startTracking:true});
    else if(!S.trackingOn&&!S.trackingBusy)await startTracking();
    else if(S.trackingOn)scheduleTrackingFrame(S.trackingGeneration,0);
  } else {
    S.cursorTestSource=S.trackingOn?'live':'none';
    if(S.cameraOn&&S.trackingOn) {
      drawHandSkeleton(S.lastLandmarks);
      const cursorTip=S.filteredCursorLandmark||S.primaryHand?.[8]||null;
      updateHandCursor(cursorTip);
      const mapped=updateViewportHandCursor(cursorTip,{updateDebug:false,deferRaycast:true});
      if(mapped)raycastViewportHandCursor(mapped,{updateDebug:false});
    } else if(!S.trackingOn)$('#handRing').style.display='none';
    setAction(S.trackingOn?'Cursor test C: full hand-tracking pipeline active':'Cursor test C: normal pipeline selected; enable camera and tracking to compare');
    if(autoStartNormalTracking) {
      if(!S.cameraOn)await startCamera({startTracking:true});
      else if(!S.trackingOn&&!S.trackingBusy)await startTracking();
    }
  }
  updateCursorTestPanel();
  return true;
}

function disableCursorDiagnostics() {
  if(!CURSOR_TEST_ACTIVE)return;
  setCursorTestMode('normal',false);
  CURSOR_TEST_ACTIVE=false; S.cursorTestMode=null;
  stopCursorVideoFrameTelemetry($('#cameraVideo'));
  $('#cursorTestPanel').hidden=true;
  delete window.__BREAK2LEARN_CURSOR_TEST__;
  S.cursorTestObserver?.disconnect(); S.cursorTestObserver=null;
  if(S.cursorTestMetricsTimer!==null)clearInterval(S.cursorTestMetricsTimer);
  S.cursorTestMetricsTimer=null;
  const url=new URL(window.location.href); url.searchParams.delete('cursorTest');
  history.replaceState(history.state,'',url);
}

function findVisibleComponentScreenPoint(componentId) {
  const record=S.componentById.get(componentId);
  if(!record||!renderer||!camera||!S.modelRoot)return null;
  S.modelRoot.updateMatrixWorld(true); camera.updateMatrixWorld();
  const candidates=[];
  record.object?.traverse?.(node=>{
    if(!node.isMesh||!isObjectEffectivelyVisible(node))return;
    const bounds=new THREE.Box3().setFromObject(node);
    if(bounds.isEmpty())return;
    candidates.push(bounds.getCenter(new THREE.Vector3()));
    for(let corner=0;corner<8;corner++)candidates.push(new THREE.Vector3(
      corner&1?bounds.max.x:bounds.min.x,corner&2?bounds.max.y:bounds.min.y,corner&4?bounds.max.z:bounds.min.z));
  });
  const rect=renderer.domElement.getBoundingClientRect();
  for(const point of candidates) {
    point.project(camera);
    if(point.z< -1||point.z>1||Math.abs(point.x)>.98||Math.abs(point.y)>.98)continue;
    const {record:hit}=raycastModelAt(new THREE.Vector2(point.x,point.y),{updateDebug:false});
    if(hit?.id===componentId)return {clientX:rect.left+(point.x+1)*rect.width/2,
      clientY:rect.top+(1-point.y)*rect.height/2,ndcX:point.x,ndcY:point.y,componentId};
  }
  return null;
}

function setupCursorTestPanel() {
  if(!CURSOR_TEST_ENABLED)return;
  const panel=$('#cursorTestPanel'),viewport=$('#viewport');
  panel.hidden=false;
  viewport.addEventListener('pointermove',mapMouseToViewportCursor,{passive:true});
  viewport.addEventListener('pointerleave',()=>{
    if(S.cursorTestMode==='mouse'){$('#handRing').style.display='none';S.lastCursorPosition=null;}
  });
  panel.addEventListener('click',event=>{
    const modeButton=event.target.closest('[data-cursor-test-mode]');
    if(modeButton){setCursorTestMode(modeButton.dataset.cursorTestMode);return;}
    if(event.target.closest('#cursorBenchmarkSelected')){runHandTrackingBenchmark(false);return;}
    if(event.target.closest('#cursorBenchmarkAll')){runHandTrackingBenchmark(true);return;}
    if(event.target.closest('#cursorBenchmarkReset')){resetHandInferenceConfig();return;}
    if(event.target.closest('#disableCursorTest'))disableCursorDiagnostics();
  });
  $('#cursorTestRange').addEventListener('input',event=>{
    S.cursorTestRange=Number(event.target.value)/100;
    if(S.cursorTestMode==='raw'&&S.primaryHand?.[8])updateViewportHandCursor(S.primaryHand[8],{updateDebug:false,deferRaycast:true});
    updateCursorTestPanel();
  });
  $('#cursorTestSensitivity').addEventListener('input',event=>{
    S.cursorTestSensitivity=Number(event.target.value)/100;
    if(S.cursorTestMode==='raw'&&S.primaryHand?.[8])updateViewportHandCursor(S.primaryHand[8],{updateDebug:false,deferRaycast:true});
    updateCursorTestPanel();
  });
  startCursorTestLongTaskObserver();
  S.cursorTestMetricsTimer=setInterval(updateCursorTestPanel,500);
  const mappingSelfTest=runCursorMappingSelfTest();
  setText('#cursorTestStatus',`Mouse test · move over the 3D viewer. ${mappingSelfTest}`);
  Object.defineProperty(window,'__BREAK2LEARN_CURSOR_TEST__',{configurable:true,value:Object.freeze({
    setMode:setCursorTestMode,
    mapLandmark:(point,range=S.cursorTestRange,sensitivity=S.cursorTestSensitivity)=>{
      const viewportRect=$('#viewport').getBoundingClientRect(),canvasRect=renderer.domElement.getBoundingClientRect();
      return mapHandLandmarkToViewport(point,viewportRect,canvasRect,true,{range,sensitivity});
    },
    simulateLandmark:simulateCursorTestLandmark,
    simulateRawLandmark:point=>{
      if(!CURSOR_TEST_ACTIVE||!point)return null;
      const viewportRect=$('#viewport').getBoundingClientRect(),canvasRect=renderer.domElement.getBoundingClientRect();
      const mapped=mapHandLandmarkToViewport(point,viewportRect,canvasRect,true,
        {range:S.cursorTestRange,sensitivity:S.cursorTestSensitivity});
      if(mapped)presentViewportHandCursor(mapped,'simulated');
      updateCursorTestPanel(); return mapped;
    },
    getComponentScreenPoint:findVisibleComponentScreenPoint,
    getSnapshot:()=>({mode:S.cursorTestMode,cameraOn:S.cameraOn,trackingOn:S.trackingOn,
      assemblyId:S.assemblyId,componentCount:S.components.length,interactionCount:S.interactionById.size,
      componentIds:S.components.map(record=>record.id),
      mechanismValue:S.mechanismController?.travelMm??S.motionController?.value??null,
      assemblyMode:S.assemblyMode,selectedId:S.selectedId,selectedName:S.selectedId?S.componentById.get(S.selectedId)?.name:null,
      cursorSource:S.cursorTestSource,cursorPosition:S.lastCursorPosition,
      inferenceConfig:{...S.handInferenceConfig},benchmarkActive:Boolean(S.handBenchmark?.active),
      canvas:{...renderer.domElement.getBoundingClientRect().toJSON()},selfTest:runCursorMappingSelfTest()})
  })});
  updateCursorTestPanel();
}

function setupControls() {
  const sensitivityControl=$('#handCursorSensitivity');
  if(sensitivityControl) {
    sensitivityControl.value=S.handCursorSensitivity;
    sensitivityControl.addEventListener('change',event=>setHandCursorSensitivity(event.target.value));
  }
  $('#handBenchmarkAll')?.addEventListener('click',()=>runHandTrackingBenchmark('single-hand-gpu'));
  $('#handBenchmarkReset')?.addEventListener('click',resetHandInferenceConfig);
  $('#handGpuTrialStart')?.addEventListener('click',tryFullResolutionGpuTracking);
  $('#handGpuBaselineRestore')?.addEventListener('click',restoreKnownGpuBaseline);
  $('#handTrackingHands')?.addEventListener('change',event=>{void setHandTrackingHandCount(event.target.value);});
  $('#chooseModelBtn').addEventListener('click', openModelPicker);
  $('#buildScrewJackBtn').addEventListener('click', loadScrewJackAssembly);
  $$('.assembly-choice-card[data-assembly-id]').forEach(button => button.addEventListener('click', () => {
    const selector=$('#assemblySelect');
    selector.value=button.dataset.assemblyId;
    selector.dispatchEvent(new Event('change', {bubbles:true}));
  }));
  $('#assemblySelect').addEventListener('change', event => {
    if (event.target.value !== 'current') loadAssemblyLibrary(event.target.value);
  });
  $('#motionBackBtn').addEventListener('click', () => operateAssemblyMotion(-S.motionController?.step || 0));
  $('#motionForwardBtn').addEventListener('click', () => operateAssemblyMotion(S.motionController?.step || 0));
  $('#motionSlider').addEventListener('input', event => {
    if (!S.motionController || S.exploded || S.assemblyMode === 'practice') return;
    S.motionController.set(Number(event.target.value));
    S.modelRoot?.updateMatrixWorld(true); S.selectionHelper?.update(); updateMechanismControls();
    setAction(`${S.motionController.label}: ${Number(S.motionController.value.toFixed(2))} ${S.motionController.unit}`);
  });
  $('#learnModeBtn').addEventListener('click', setAssemblyLearnMode);
  $('#practiceModeBtn').addEventListener('click', beginAssemblyPractice);
  $('#trainingAssembleBtn').addEventListener('click', () => setTrainingDirection('assemble'));
  $('#trainingDisassembleBtn').addEventListener('click', () => setTrainingDirection('disassemble'));
  $('#assemblyGestureDemosBtn').addEventListener('click', () => $('#learnGesturesNav')?.click());
  $('#previousAssemblyStep').addEventListener('click', () => {
    S.assemblyStepIndex = Math.max(0, S.assemblyStepIndex - 1); updateAssemblyLearning();
  });
  $('#nextAssemblyStep').addEventListener('click', () => {
    S.assemblyStepIndex = Math.min(Math.max(0, S.trainingSteps.length - 1), S.assemblyStepIndex + 1);
    updateAssemblyLearning();
  });
  $('#retractScrewBtn').addEventListener('click', () => operateScrewJack(-1));
  $('#advanceScrewBtn').addEventListener('click', () => operateScrewJack(1));
  $('#screwTravelSlider').addEventListener('input', event => {
    if (!S.mechanismController || S.exploded) return;
    S.mechanismController.setTravel(Number(event.target.value));
    S.modelRoot?.updateMatrixWorld(true); S.selectionHelper?.update();
    updateModelControls(); updateMetrics();
    setAction(`Power screw at ${S.mechanismController.travelMm.toFixed(0)} mm travel · ${S.mechanismController.revolutions.toFixed(2)} turns`);
  });
  $('#modelFile').addEventListener('change', event => {
    const file = event.target.files?.[0];
    if (!file) return;
    console.info('[BREAK2LEARN] File selected', {filename: file.name, bytes: file.size, type: file.type || 'unknown'});
    setText('#workspaceMessage', `Selected ${file.name} (${readableSize(file.size)}). Preparing import…`);
    importModel(file);
  });
  $('#addNxDependenciesBtn').addEventListener('click', () => $('#nxDependencyFolder').click());
  $('#addNxDependenciesTopBtn').addEventListener('click', () => $('#nxDependencyFolder').click());
  $('#nxDependencyFolder').addEventListener('change', event => {
    S.nxDependencyFiles = [...(event.target.files || [])].filter(file => file.name.toLowerCase().endsWith('.prt'));
    const totalBytes = S.nxDependencyFiles.reduce((sum, file) => sum + file.size, 0);
    const status = S.nxDependencyFiles.length
      ? `${S.nxDependencyFiles.length} .prt reference file${S.nxDependencyFiles.length === 1 ? '' : 's'} selected (${readableSize(totalBytes)}). These will be included with the next PRT upload.`
      : 'No .prt reference files found in that folder. You can still import a self-contained part.';
    setText('#nxDependencyStatus', status);
    setText('#nxDependencyToolbarStatus', status);
    $('#nxDependencyToolbarStatus').hidden = false;
    event.target.value = '';
  });
  $('#uploadTopBtn').addEventListener('click', openModelPicker);
  $('#replaceModelBtn').addEventListener('click', openModelPicker);
  $('#sectionNav').addEventListener('click', event => {
    const button = event.target.closest('.nav-item');
    if (button && $('#sectionNav').contains(button)) setDashboardSection(button.dataset.mode);
  });
  $('#gestureLearning').addEventListener('click', event => {
    const practice = event.target.closest('[data-practice]');
    if (practice && !practice.disabled) { beginGestureLearning(practice.dataset.practice); return; }
    const action = event.target.closest('[data-learning-action]')?.dataset.learningAction;
    if (action === 'exit') exitGestureLearning();
    else if (action === 'retry') retryGestureLearning();
  });
  $('#startGestureTest').addEventListener('click', () => {
    const verified = LEARNABLE_GESTURES.filter(gesture => S.verifiedGestureActions.has(gesture));
    if (!verified.length) { setPracticeFeedback('Test a real gesture action from the live viewer first.'); return; }
    const target = verified[Math.floor(Math.random() * verified.length)];
    beginGestureLearning(target, 'test');
  });
  $('#sectionActionButton').addEventListener('click', handleSectionAction);
  $('#cameraBtn').addEventListener('click', toggleCamera);
  $('#trackingBtn').addEventListener('click', toggleHandTracking);
  $('#restartCameraBtn').addEventListener('click', restartCamera);
  $('#resetBtn').addEventListener('click', resetView);
  $('#explodeBtn').addEventListener('click', () => setExploded(!S.exploded));
  $('#sectionBtn').addEventListener('click', () => setSection(!S.section));
  $('#assembleBtn').addEventListener('click', reassemble);
  $('#hideComponentBtn').addEventListener('click', hideSelectedComponent);
  $('#isolateComponentBtn').addEventListener('click', isolateSelectedComponent);
  $('#restoreComponentBtn').addEventListener('click', restoreSelectedComponent);
  $('#showAllComponentsBtn').addEventListener('click', showAllComponents);
  window.addEventListener('pagehide', stopCamera);
  updateCameraControls(); updateModelControls(); syncModelOverlay(); refreshGestureLessonStatuses(); renderDashboardSection(); updateInteractionDebug();
}

function init() {
  init3D(); setupGestures(); setupSettings(); setupGestureStudio(); setupTheme(); setupControls(); setupModelLibrary(); checkBridge();
  setupCursorTestPanel();
  window.addEventListener('dragover', event => event.preventDefault());
  window.addEventListener('drop', event => {
    event.preventDefault(); const file = event.dataTransfer?.files?.[0]; if (file) importModel(file);
  });
}
init();
