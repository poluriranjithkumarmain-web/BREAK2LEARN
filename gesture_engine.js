const FINGERS = [
  {name:'index', mcp:5, pip:6, dip:7, tip:8},
  {name:'middle', mcp:9, pip:10, dip:11, tip:12},
  {name:'ring', mcp:13, pip:14, dip:15, tip:16},
  {name:'pinky', mcp:17, pip:18, dip:19, tip:20}
];

// Keep intentional drag travel under one pixel at 640-wide camera input.
export const PINCH_DRAG_START_DISTANCE = .001;
export const PINCH_DRAG_MIN_FRAME_DELTA = .0001;
export const PINCH_SELECTION_RETRY_DISTANCE = .001;

export const GESTURE_CATALOG = [
  {name:'OPEN PALM', pose:'Five fingers extended, comfortably spread, palm toward camera.', action:'Release a drag and return interaction to neutral.'},
  {name:'POINTING', pose:'Index extended; middle, ring and little fingers curled.', action:'Select and inspect the component under the fingertip.'},
  {name:'TWO FINGERS', pose:'Index and middle extended; ring and little fingers curled; thumb relaxed.', action:'Pan the camera while moving the hand.'},
  {name:'FIST', pose:'All four fingers curled and thumb folded; hold steadily.', action:'Rotate the complete assembly while moving the hand.'},
  {name:'PINCH', pose:'Bring thumb and index fingertips together.', action:'Select a component and begin a stable grab.'},
  {name:'PINCH MOVEMENT', pose:'Maintain thumb-index pinch while moving the hand.', action:'Drag the grabbed component with a stable grab offset.'},
  {name:'THUMBS UP', pose:'Thumb extended upward; other fingers curled.', action:'Confirm the selected part or guided placement.'},
  {name:'TWO-HAND SPREAD', pose:'Show two hands and deliberately move them farther apart.', action:'Zoom the camera in proportionally.'},
  {name:'TWO-HAND CLOSE', pose:'Show two hands and deliberately move them closer together.', action:'Zoom the camera out proportionally.'},
  {name:'TWO OPEN PALMS', pose:'Hold both open palms still and facing the camera.', action:'Reset the camera view without moving components.'},
  {name:'HAND SWIPE', pose:'Swipe an open hand horizontally with a deliberate quick motion.', action:'Rotate the camera to the next viewing angle.'},
  {name:'CIRCULAR FINGER MOTION', pose:'Trace a clear circle with the extended index fingertip.', action:'Turn a supported mechanical input through its real controller.'},
  {name:'FINGER UP/DOWN', pose:'Point, then move the index fingertip vertically.', action:'Move a supported screw or piston along its permitted travel.'},
  {name:'PALM HOLD', pose:'Keep one open palm steady beyond the hold threshold.', action:'Run a mechanism while held; release pauses it.'},
  {name:'THREE-FINGER HOLD', pose:'Hold index, middle and ring extended; thumb and little finger curled.', action:'Switch to Learn Mode.'},
  {name:'THUMB-LITTLE-FINGER', pose:'Extend thumb and little finger; curl the three middle fingers.', action:'Show a hint for the active learning or practice task.'},
  {name:'DOUBLE PINCH', pose:'Pinch, release, then pinch again within the configured time window.', action:'Select on the first pinch and confirm on the second.'},
  {name:'HOLD POINTING', pose:'Point at a component and hold the fingertip steady.', action:'Show detailed component, material, dimensions and relationship data.'},
  {name:'FREE 360 ORBIT', pose:'Hold a stable L shape: thumb and index extended, other fingers curled, with the thumb-index angle open.', action:'Orbit the camera around the assembly centre; release the pose to stop.'}
];

const clamp = (value, min = 0, max = 1) => Math.max(min, Math.min(max, value));
const smoothstep = (value, low, high) => {
  const t = clamp((value - low) / (high - low));
  return t * t * (3 - 2 * t);
};
const GESTURE_ALIASES = {
  'PINCH MOVEMENT':'PINCH',
  'FINGER UP':'FINGER UP/DOWN', 'FINGER DOWN':'FINGER UP/DOWN',
  'HAND SWIPE LEFT':'HAND SWIPE', 'HAND SWIPE RIGHT':'HAND SWIPE'
};

export class GestureEngine {
  constructor({
    cooldown = 650, sensitivity = 1, smoothing = .45, pinchSensitivity = null,
    confidenceThreshold = .64, activationMs = 300, doublePinchWindowMs = 650,
    gestureSensitivity = .9, pinchDetectionSensitivity = 1, pinchActivationThreshold = .32,
    pinchReleaseThreshold = .44,
    palmHoldMs = 950, pointingHoldMs = 1050, threeFingerHoldMs = 700,
    enabledGestures = null, onUpdate = () => {}, onCommand = () => {}, onContinuous = () => {}, onInteractionTrace = () => {}
  } = {}) {
    this.cooldown = cooldown; this.sensitivity = sensitivity; this.smoothing = smoothing;
    this.confidenceThreshold = confidenceThreshold;
    this.gestureSensitivity = gestureSensitivity;
    this.pinchDetectionSensitivity = Number.isFinite(pinchSensitivity)
      ? clamp(pinchSensitivity/.30,.55,1.4) : pinchDetectionSensitivity;
    this.pinchActivationThreshold = pinchActivationThreshold;
    this.pinchReleaseThreshold = Math.max(pinchActivationThreshold + .02, pinchReleaseThreshold);
    this.frameAspectRatio = 1;
    this.activationMs = activationMs; this.doublePinchWindowMs = doublePinchWindowMs;
    this.palmHoldMs = palmHoldMs; this.pointingHoldMs = pointingHoldMs; this.threeFingerHoldMs = threeFingerHoldMs;
    this.enabledGestures = enabledGestures || Object.fromEntries(GESTURE_CATALOG.map(item => [item.name, true]));
    this.onUpdate = onUpdate; this.onCommand = onCommand; this.onContinuous = onContinuous; this.onInteractionTrace=onInteractionTrace;
    this.reset();
  }

  confidenceScore(scores) {
    if (!scores.length) return 0;
    const safe = scores.map(score => Math.max(.05, clamp(score)));
    return Math.exp(safe.reduce((sum, score) => sum + Math.log(score), 0) / safe.length);
  }

  setOptions(options = {}) {
    if (Number.isFinite(options.cooldown)) this.cooldown = clamp(options.cooldown, 250, 2500);
    if (Number.isFinite(options.sensitivity)) this.sensitivity = clamp(options.sensitivity, .4, 2.5);
    if (Number.isFinite(options.smoothing)) this.smoothing = clamp(options.smoothing, 0, .9);
    if (Number.isFinite(options.pinchSensitivity) && !Number.isFinite(options.pinchDetectionSensitivity)) this.pinchDetectionSensitivity = clamp(options.pinchSensitivity/.30,.55,1.4);
    if (Number.isFinite(options.gestureSensitivity)) this.gestureSensitivity = clamp(options.gestureSensitivity, .55, 1.4);
    if (Number.isFinite(options.pinchDetectionSensitivity)) this.pinchDetectionSensitivity = clamp(options.pinchDetectionSensitivity, .55, 1.4);
    if (Number.isFinite(options.pinchActivationThreshold)) this.pinchActivationThreshold = clamp(options.pinchActivationThreshold, .12, .48);
    if (Number.isFinite(options.pinchReleaseThreshold)) this.pinchReleaseThreshold = Math.max(this.pinchActivationThreshold + .02, clamp(options.pinchReleaseThreshold, .16, .64));
    if (Number.isFinite(options.confidenceThreshold)) this.confidenceThreshold = clamp(options.confidenceThreshold, .45, .92);
    if (Number.isFinite(options.activationMs)) this.activationMs = clamp(options.activationMs, 120, 1000);
    if (Number.isFinite(options.doublePinchWindowMs)) this.doublePinchWindowMs = clamp(options.doublePinchWindowMs, 300, 1200);
    if (Number.isFinite(options.palmHoldMs)) this.palmHoldMs = clamp(options.palmHoldMs, 600, 1800);
    if (Number.isFinite(options.pointingHoldMs)) this.pointingHoldMs = clamp(options.pointingHoldMs, 650, 2000);
    if (Number.isFinite(options.threeFingerHoldMs)) this.threeFingerHoldMs = clamp(options.threeFingerHoldMs, 500, 1500);
    if (Number.isFinite(options.dragSpeed)) this.dragSpeed = clamp(options.dragSpeed, .4, 2.5);
    if (Number.isFinite(options.zoomSensitivity)) this.zoomSensitivity = clamp(options.zoomSensitivity, .4, 2.5);
    if (Number.isFinite(options.rotationSensitivity)) this.rotationSensitivity = clamp(options.rotationSensitivity, .4, 2.5);
    if (options.enabledGestures) this.enabledGestures = {...this.enabledGestures, ...options.enabledGestures};
  }

  reset() {
    this.state = 'READY'; this.filteredHands = []; this.history = []; this.spanHistory = [];
    this.poseCandidate = ''; this.poseSince = 0; this.candidateGesture = ''; this.candidateSince = 0;
    this.activeGesture = ''; this.lastCommandAt = new Map(); this.lastPalm = null; this.lastCursor = null;
    this.pinchActive = false; this.pinchOrigin = null; this.lastPinchCursor = null; this.pinchCommandFired=false; this.pinchPendingGesture=''; this.pinchMovedSinceStart=false;
    this.pinchCommandAttemptedAt=null; this.lastPinchAttemptCursor=null;
    this.pinchReleaseSince = null; this.pinchDebug = {distance:null,state:'NO HAND'};
    this.lastPinchReleaseAt = -Infinity; this.doublePinchActive = false; this.lastPinchReleaseApplied = false;
    this.openPalmActionFired = false; this.pointActionFired = false; this.twoHandSpan = null; this.lastCircleTotal = 0;
    this.lastUpdate = null; this.lastDirection = '';
    this.freeOrbitStarted = false; this.lastFreeOrbitUpdateAt = -Infinity;
    this.handLossSince = null; this.landmarkLossGraceMs = 140;
  }

  isEnabled(name) {
    const key = GESTURE_ALIASES[name] || name;
    return this.enabledGestures[key] !== false;
  }

  setFrameSize(width, height) {
    if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
      this.frameAspectRatio = width / height;
    }
  }

  point(value) { return {x:value.x, y:value.y, z:Number.isFinite(value.z) ? value.z : 0}; }
  distance(a, b) { return Math.hypot((a.x - b.x) * this.frameAspectRatio, a.y - b.y); }
  distance3(a, b) { return Math.hypot((a.x - b.x) * this.frameAspectRatio, a.y - b.y, ((a.z || 0) - (b.z || 0)) * this.frameAspectRatio); }

  filterHand(hand, slot) {
    const previous = this.filteredHands[slot];
    const alpha = previous ? Math.max(.08, 1 - this.smoothing) : 1;
    const filtered = previous?.length===hand.length ? previous : new Array(hand.length);
    for (let index=0;index<hand.length;index++) {
      const point=hand[index], old=previous?.[index], target=filtered[index];
      const pointAlpha = index===4 || index===8 ? Math.max(alpha,.62) : alpha;
      const rawZ=Number.isFinite(point.z)?point.z:0;
      if (old) {
        target.x=old.x+pointAlpha*(point.x-old.x); target.y=old.y+pointAlpha*(point.y-old.y);
        target.z=old.z+pointAlpha*(rawZ-old.z);
      } else filtered[index]={x:point.x,y:point.y,z:rawZ};
    }
    this.filteredHands[slot] = filtered;
    return filtered;
  }

  scale(hand) { return Math.max(.025, this.distance(hand[5], hand[17])); }

  palm(hand) {
    const center = {x:0, y:0, z:0};
    for (const index of [0, 5, 9, 13, 17]) {
      center.x += hand[index].x; center.y += hand[index].y; center.z += hand[index].z;
    }
    center.x /= 5; center.y /= 5; center.z /= 5;
    return center;
  }

  angleAt(hand, first, joint, last) {
    const rawA = this.point(hand[first]), rawB = this.point(hand[joint]), rawC = this.point(hand[last]);
    const a={x:rawA.x*this.frameAspectRatio,y:rawA.y,z:rawA.z*this.frameAspectRatio};
    const b={x:rawB.x*this.frameAspectRatio,y:rawB.y,z:rawB.z*this.frameAspectRatio};
    const c={x:rawC.x*this.frameAspectRatio,y:rawC.y,z:rawC.z*this.frameAspectRatio};
    const ab = {x:a.x-b.x, y:a.y-b.y, z:a.z-b.z};
    const cb = {x:c.x-b.x, y:c.y-b.y, z:c.z-b.z};
    const divisor = Math.hypot(ab.x,ab.y,ab.z) * Math.hypot(cb.x,cb.y,cb.z);
    if (!divisor) return 0;
    const cosine = clamp((ab.x*cb.x + ab.y*cb.y + ab.z*cb.z) / divisor, -1, 1);
    return Math.acos(cosine) * 180 / Math.PI;
  }

  fingerProfile(hand, finger, scale) {
    const pipAngle = this.angleAt(hand, finger.mcp, finger.pip, finger.tip);
    const dipAngle = this.angleAt(hand, finger.pip, finger.dip, finger.tip);
    const tipRadius = this.distance3(hand[finger.tip], hand[0]);
    const pipRadius = this.distance3(hand[finger.pip], hand[0]);
    const ratio = tipRadius / Math.max(pipRadius, scale * .08);
    const extendedConfidence = Math.min(smoothstep(pipAngle, 135, 174), smoothstep(ratio, 1.01, 1.32));
    const curledConfidence = Math.max(1 - smoothstep(pipAngle, 120, 158), 1 - smoothstep(ratio, 1.02, 1.28));
    return {
      name:finger.name, pipAngle, dipAngle, tipRadius, pipRadius, ratio,
      extended:pipAngle > 151 && ratio > 1.08 && extendedConfidence > .35,
      curled:(pipAngle < 139 || ratio < 1.14) && curledConfidence > .35,
      extendedConfidence, curledConfidence
    };
  }

  thumbProfile(hand, scale) {
    const length = this.distance3(hand[4], hand[2]) / scale;
    const angle = this.angleAt(hand, 2, 3, 4);
    const palmDistances = [5, 9, 13, 17].map(index => this.distance3(hand[4], hand[index]) / scale);
    const nearPalm = Math.min(...palmDistances);
    const extendedConfidence = Math.min(smoothstep(length, .4, .95), smoothstep(angle, 105, 155));
    const extended = length > .72 && angle > 120 && extendedConfidence > .28;
    const foldedConfidence = extended ? 0 : Math.max(1 - smoothstep(nearPalm, .58, 1.08), 1 - smoothstep(length, .48, .9));
    return {
      extended,
      folded:!extended && (nearPalm < .82 || length < .62),
      raised:hand[4].y < hand[2].y - scale * .34,
      extendedConfidence, foldedConfidence, length, angle, nearPalm
    };
  }

  palmFacingScore(hand) {
    const pinky = this.point(hand[17]), index = this.point(hand[5]);
    const middle = this.point(hand[9]), wrist = this.point(hand[0]);
    const across = {x:(pinky.x-index.x)*this.frameAspectRatio, y:pinky.y-index.y, z:(pinky.z-index.z)*this.frameAspectRatio};
    const along = {x:(middle.x-wrist.x)*this.frameAspectRatio, y:middle.y-wrist.y, z:(middle.z-wrist.z)*this.frameAspectRatio};
    const crossZ = across.x*along.y - across.y*along.x;
    const magnitude = Math.hypot(...Object.values(across)) * Math.hypot(...Object.values(along));
    if (!magnitude) return .5;
    return clamp((Math.abs(crossZ) / magnitude - .08) / .62);
  }

  handProfile(hand) {
    const scale = this.scale(hand);
    const fingers = FINGERS.map(finger => this.fingerProfile(hand, finger, scale));
    const thumb = this.thumbProfile(hand, scale);
    return {hand, scale, pinchRatio:this.pinchRatio(hand,scale), palm:this.palm(hand), fingers, thumb, facing:this.palmFacingScore(hand)};
  }

  pinchRatio(hand, scale) {
    const thumb=hand[4], index=hand[8];
    const planar=this.distance(thumb,index);
    const depth=Math.abs((thumb.z||0)-(index.z||0));
    return Math.hypot(planar,depth*.35) / scale;
  }

  matchPose(name, required, profile, options = {}) {
    if (!required.every(([part, state]) => profile[part]?.[state])) return null;
    const scores = required.map(([part, state]) => profile[part][`${state}Confidence`] ?? 1);
    if (options.facing) scores.push(.5 + .5 * profile.facing);
    return {name, confidence:this.confidenceScore(scores)};
  }

  classifyPose(profile, time = 0) {
    const {fingers:f, thumb:t, hand, scale} = profile;
    const index=f[0], middle=f[1], ring=f[2], pinky=f[3];
    const poses = [
      this.matchPose('THUMBS UP', [['thumb','extended'],['index','curled'],['middle','curled'],['ring','curled'],['pinky','curled']], {...profile, index, middle, ring, pinky, thumb:{...t, extended:t.extended && t.raised}}, {facing:false}),
      this.matchPose('THUMB-LITTLE-FINGER', [['thumb','extended'],['index','curled'],['middle','curled'],['ring','curled'],['pinky','extended']], {...profile, index, middle, ring, pinky, thumb:t}),
      this.matchPose('THREE-FINGER HOLD', [['index','extended'],['middle','extended'],['ring','extended'],['pinky','curled'],['thumb','folded']], {...profile, index, middle, ring, pinky, thumb:t}),
      this.matchPose('TWO FINGERS', [['index','extended'],['middle','extended'],['ring','curled'],['pinky','curled']], {...profile, index, middle, ring, pinky, thumb:t}),
      this.matchPose('FREE 360 ORBIT', [['thumb','extended'],['index','extended'],['middle','curled'],['ring','curled'],['pinky','curled']], {...profile, index, middle, ring, pinky, thumb:t}),
      this.matchPose('POINTING', [['index','extended'],['middle','curled'],['ring','curled'],['pinky','curled'],['thumb','folded']], {...profile, index, middle, ring, pinky, thumb:t}),
      this.matchPose('FIST', [['index','curled'],['middle','curled'],['ring','curled'],['pinky','curled'],['thumb','folded']], {...profile, index, middle, ring, pinky, thumb:t}),
      this.matchPose('OPEN PALM', [['index','extended'],['middle','extended'],['ring','extended'],['pinky','extended'],['thumb','extended']], {...profile, index, middle, ring, pinky, thumb:t}, {facing:true})
    ].filter(Boolean).filter(pose => pose.name==='OPEN PALM'
      ? this.isEnabled('OPEN PALM') || this.isEnabled('PALM HOLD')
      : pose.name==='POINTING'
        ? ['POINTING','HOLD POINTING','FINGER UP/DOWN','CIRCULAR FINGER MOTION'].some(item=>this.isEnabled(item))
        : this.isEnabled(pose.name));
    const pinchRatio = Number.isFinite(profile.pinchRatio) ? profile.pinchRatio : this.pinchRatio(hand,scale);
    const pinchThreshold = (this.pinchActive ? this.pinchReleaseThreshold : this.pinchActivationThreshold) * this.pinchDetectionSensitivity;
    const freeOrbit = poses.find(pose => pose.name==='FREE 360 ORBIT');
    if (freeOrbit) {
      const thumb={x:hand[4].x-hand[2].x,y:hand[4].y-hand[2].y,z:(hand[4].z||0)-(hand[2].z||0)};
      const indexVector={x:hand[8].x-hand[5].x,y:hand[8].y-hand[5].y,z:(hand[8].z||0)-(hand[5].z||0)};
      const divisor=Math.hypot(thumb.x,thumb.y,thumb.z)*Math.hypot(indexVector.x,indexVector.y,indexVector.z);
      const angle=divisor ? Math.acos(clamp((thumb.x*indexVector.x+thumb.y*indexVector.y+thumb.z*indexVector.z)/divisor,-1,1))*180/Math.PI : 0;
      const hasLAngle=angle>=42 && angle<=138;
      const notPinching=pinchRatio>this.pinchReleaseThreshold*this.pinchDetectionSensitivity;
      const lFit=hasLAngle ? Math.min(smoothstep(angle,42,68),1-smoothstep(angle,118,138)) : 0;
      if (!hasLAngle || !notPinching) poses.splice(poses.indexOf(freeOrbit),1);
      else freeOrbit.confidence=Math.min(freeOrbit.confidence,.72+.28*lFit);
    }
    if ((this.isEnabled('PINCH') || this.isEnabled('DOUBLE PINCH')) && pinchRatio <= pinchThreshold) {
      this.pinchReleaseSince=null;
      poses.push({name:'PINCH', confidence:clamp(.96 + .04 * (1 - pinchRatio / Math.max(pinchThreshold, .01)))});
    } else if (this.pinchActive) {
      this.pinchReleaseSince ??= time;
      if (time-this.pinchReleaseSince < 140) poses.push({name:'PINCH',confidence:.9});
    } else {
      this.pinchReleaseSince=null;
    }
    poses.sort((a,b) => a.name==='PINCH'?-1:b.name==='PINCH'?1:b.confidence-a.confidence);
    return poses[0] || null;
  }

  addSample(profile, time, pose) {
    const hand = profile.hand;
    this.history.push({time, pose, scale:profile.scale, palm:profile.palm,
      wrist:this.point(hand[0]), tip:this.point(hand[8])});
    while (this.history.length && time - this.history[0].time > 4000) this.history.shift();
  }

  samplesSince(ms, pose = null) {
    if (!this.history.length) return [];
    const newest = this.history[this.history.length - 1];
    const result=[];
    for(let index=this.history.length-1;index>=0;index--) {
      const sample=this.history[index];
      if (newest.time-sample.time>ms || (pose && sample.pose!==pose)) break;
      result.push(sample);
    }
    return result.reverse();
  }

  trajectory(ms, pose) {
    const points = this.samplesSince(ms, pose);
    if (points.length < 3) return null;
    const first=points[0], last=points[points.length-1], duration=(last.time-first.time)/1000;
    if (duration <= .04) return null;
    const scale=points.reduce((sum,item)=>sum+item.scale,0)/points.length;
    const dx=(last.palm.x-first.palm.x)/scale, dy=(last.palm.y-first.palm.y)/scale;
    return {points, duration, scale, dx, dy, speed:Math.hypot(dx,dy)/duration, lastDx:(last.palm.x-points.at(-2).palm.x)/scale, lastDy:(last.palm.y-points.at(-2).palm.y)/scale};
  }

  detectSwipe() {
    const motion=this.trajectory(520,'OPEN PALM');
    if (!motion || motion.duration < .14 || motion.duration > .55) return null;
    const horizontal=Math.abs(motion.dx), vertical=Math.abs(motion.dy);
    if (horizontal < .78 || horizontal < vertical*1.65 || motion.speed < 1.55) return null;
    return {name:'HAND SWIPE', direction:motion.dx > 0 ? 'SWIPE LEFT' : 'SWIPE RIGHT', confidence:clamp(.62+Math.min(.32,(horizontal-.78)*.28))};
  }

  detectVerticalPoint() {
    const motion=this.trajectory(360,'POINTING');
    if (!motion || motion.duration < .12 || motion.duration > .38 || Math.abs(motion.dy) < .25 || Math.abs(motion.dy) < Math.abs(motion.dx)*1.3 || motion.speed < .62) return null;
    return {name:motion.dy < 0 ? 'FINGER UP' : 'FINGER DOWN', confidence:clamp(.62+Math.min(.3,(Math.abs(motion.dy)-.25)*.45)), deltaY:motion.lastDy, amount:motion.dy};
  }

  isCircleInProgress() {
    const points=this.samplesSince(700,'POINTING');
    if (points.length < 5) return false;
    const vectors=points.map(item=>({x:(item.tip.x-item.wrist.x)/item.scale,y:(item.tip.y-item.wrist.y)/item.scale}));
    const radii=vectors.map(item=>Math.hypot(item.x,item.y));
    const averageRadius=radii.reduce((sum,value)=>sum+value,0)/radii.length;
    if (averageRadius < .3 || averageRadius > 3) return false;
    const variation=Math.sqrt(radii.reduce((sum,value)=>sum+(value-averageRadius)**2,0)/radii.length)/averageRadius;
    if (variation > .45) return false;
    let sweep=0, path=0, lastStep=0;
    for(let i=1;i<vectors.length;i++) {
      const a=vectors[i-1], b=vectors[i];
      const delta=Math.atan2(a.x*b.y-a.y*b.x,a.x*b.x+a.y*b.y);
      if (Math.abs(delta) < 1.35) { sweep+=delta; path+=Math.abs(delta); if(i===vectors.length-1) lastStep=delta; }
    }
    return path > Math.PI*.45 && Math.abs(sweep) > Math.PI*.4 && Math.abs(sweep)/Math.max(.001,path) > .65 && Math.abs(lastStep) > .002;
  }

  detectCircle() {
    const points=this.samplesSince(4000,'POINTING');
    if (points.length < 10) return null;
    const vectors=points.map(item=>({x:(item.tip.x-item.wrist.x)/item.scale,y:(item.tip.y-item.wrist.y)/item.scale,time:item.time}));
    const radii=vectors.map(item=>Math.hypot(item.x,item.y));
    const averageRadius=radii.reduce((sum,value)=>sum+value,0)/radii.length;
    if (averageRadius < .32 || averageRadius > 3) return null;
    let sweep=0, step=0;
    for(let i=1;i<vectors.length;i++) {
      const a=vectors[i-1], b=vectors[i];
      const delta=Math.atan2(a.x*b.y-a.y*b.x,a.x*b.x+a.y*b.y);
      if (Math.abs(delta) < 1.35) { sweep+=delta; if(i===vectors.length-1) step=delta; }
    }
    const duration=(vectors.at(-1).time-vectors[0].time)/1000;
    const closure=Math.hypot(vectors.at(-1).x-vectors[0].x,vectors.at(-1).y-vectors[0].y);
    if (duration < .35 || duration > 4 || Math.abs(sweep) < Math.PI*1.38 || closure > averageRadius*1.2 || Math.abs(step) < .002) return null;
    const confidence=clamp(.64 + .2*Math.min(1,(Math.abs(sweep)-Math.PI*1.38)/Math.PI) + .16*(1-closure/(averageRadius*1.2)));
    return {name:'CIRCULAR FINGER MOTION', sweep, step, direction:sweep < 0 ? 'COUNTERCLOCKWISE' : 'CLOCKWISE', confidence};
  }

  isPointingStill() {
    const points=this.samplesSince(280,'POINTING');
    if (points.length < 4) return false;
    const first=points[0], last=points.at(-1), scale=(first.scale+last.scale)/2;
    const tipTravel=this.distance(first.tip,last.tip)/scale;
    const palmTravel=this.distance(first.palm,last.palm)/scale;
    return tipTravel < .18 && palmTravel < .16;
  }

  updatePose(name, time) {
    if (name !== this.poseCandidate) { this.poseCandidate=name; this.poseSince=time; }
    if (!name) this.poseSince=0;
  }

  requiredDuration(name) {
    const base=this.activationMs;
    return ({
      'PINCH':Math.max(70,Math.min(140,this.activationMs*.20)),
      'PINCH MOVEMENT':Math.max(70,Math.min(140,this.activationMs*.20)),
      'FINGER UP':130, 'FINGER DOWN':130,
      'HAND SWIPE':0, 'CIRCULAR FINGER MOTION':80,
      'OPEN PALM':Math.max(160,base*.5), 'POINTING':Math.max(280,base),
      'TWO FINGERS':Math.max(230,base*.8), 'FIST':Math.max(380,base*1.2),
      'THUMBS UP':Math.max(450,base*1.3), 'TWO-HAND SPREAD':100,
      'TWO-HAND CLOSE':100, 'TWO OPEN PALMS':Math.max(850,this.activationMs*2.2),
      'PALM HOLD':Math.max(this.palmHoldMs,base), 'THREE-FINGER HOLD':Math.max(this.threeFingerHoldMs,base),
      'THUMB-LITTLE-FINGER':Math.max(500,base*1.5), 'DOUBLE PINCH':0,
      'HOLD POINTING':Math.max(this.pointingHoldMs,base), 'FREE 360 ORBIT':Math.max(200,base*.65)
    })[name] ?? base;
  }

  stabilize(name, confidence, time, poseElapsed = null) {
    const pinchFamily=gesture=>['PINCH','PINCH MOVEMENT','DOUBLE PINCH'].includes(gesture);
    if (name !== this.candidateGesture && !(pinchFamily(name) && pinchFamily(this.candidateGesture))) {
      this.candidateGesture=name; this.candidateSince=time;
    } else this.candidateGesture=name;
    const threshold=this.confidenceThreshold - (this.activeGesture===name ? .08 : 0);
    const elapsed=poseElapsed == null ? time-this.candidateSince : poseElapsed;
    const adjustedConfidence=clamp(.5+(confidence-.5)*this.gestureSensitivity);
    return adjustedConfidence >= threshold && elapsed >= this.requiredDuration(name);
  }

  canTrigger(name, time) {
    const last=this.lastCommandAt.get(name) ?? -Infinity;
    const wait=name==='HAND SWIPE' ? Math.max(this.cooldown,1100) : this.cooldown;
    if (time-last < wait) return false;
    this.lastCommandAt.set(name,time);
    return true;
  }

  callCommand(name, payload, time, cooldownName = name) {
    if (!this.canTrigger(cooldownName,time)) return false;
    return this.onCommand(name,payload) === true;
  }

  traceInteraction(name,time,details={}) {
    this.onInteractionTrace({name,time,details});
  }

  endPinch(time) {
    if (!this.pinchActive) return;
    this.traceInteraction('PINCH_RELEASE',time,{gesture:this.pinchPendingGesture,moved:this.pinchMovedSinceStart});
    this.lastPinchReleaseApplied=this.onContinuous('PINCH_END',{}) === true;
    this.pinchActive=false; this.pinchOrigin=null; this.lastPinchCursor=null; this.pinchCommandFired=false; this.pinchPendingGesture='';
    this.pinchCommandAttemptedAt=null; this.lastPinchAttemptCursor=null; this.pinchReleaseSince=null;
    if (!this.doublePinchActive) this.lastPinchReleaseAt=this.pinchMovedSinceStart?-Infinity:time;
    else { this.lastPinchReleaseAt=-Infinity; this.doublePinchActive=false; }
    this.pinchMovedSinceStart=false;
  }

  stopActive(time, next) {
    if (this.activeGesture==='PALM HOLD' && next!=='PALM HOLD') this.onCommand('PALM HOLD END',{});
    if ((this.activeGesture==='PINCH' || this.activeGesture==='PINCH MOVEMENT' || this.activeGesture==='DOUBLE PINCH') && !['PINCH','PINCH MOVEMENT','DOUBLE PINCH'].includes(next)) this.endPinch(time);
    if (this.activeGesture==='FREE 360 ORBIT' && next!=='FREE 360 ORBIT') {
      if (this.freeOrbitStarted) this.onCommand('FREE 360 ORBIT END',{});
      this.freeOrbitStarted=false;
    }
  }

  finish(update) {
    const pinch=this.pinchDebug || {};
    update.pinchDistanceRatio=pinch.distance ?? null;
    update.pinchState=pinch.state || 'NO HAND';
    update.pinchThumb=pinch.thumb || null;
    update.pinchIndex=pinch.index || null;
    update.pinchActivationThreshold=pinch.activationThreshold ?? this.pinchActivationThreshold*this.pinchDetectionSensitivity;
    update.pinchReleaseThreshold=pinch.releaseThreshold ?? this.pinchReleaseThreshold*this.pinchDetectionSensitivity;
    this.state=update.state;
    this.lastUpdate=update;
    this.onUpdate(update);
    return update;
  }

  process(hands, time = performance.now()) {
    const previousPinchDebug=this.pinchDebug;
    this.pinchDebug={distance:null,state:hands?.length?'CHECKING':'NO HAND',
      activationThreshold:this.pinchActivationThreshold*this.pinchDetectionSensitivity,
      releaseThreshold:this.pinchReleaseThreshold*this.pinchDetectionSensitivity};
    if (!hands?.length) {
      if (this.handLossSince===null) this.handLossSince=time;
      const lossDuration=time-this.handLossSince;
      if ((this.pinchActive || this.activeGesture) && lossDuration<=this.landmarkLossGraceMs) {
        this.pinchDebug={...previousPinchDebug,state:this.pinchActive?'HOLDING':'TEMPORARY LOSS'};
        const heldGesture=this.activeGesture || 'PINCH';
        return this.finish({state:`TEMPORARY LANDMARK LOSS (${Math.ceil(this.landmarkLossGraceMs-lossDuration)} ms)`,
          gesture:`HOLDING ${heldGesture}`,detectedGesture:heldGesture,stableGesture:heldGesture,stable:true,
          confidence:this.lastUpdate?.confidence||0,activationDelayMs:null,
          action:'Landmarks briefly lost; holding current interaction',actionApplied:null,handCount:0});
      }
      this.handLossSince=null;
      this.stopActive(time,''); this.endPinch(time); this.filteredHands=[]; this.history=[]; this.spanHistory=[];
      this.poseCandidate=''; this.poseSince=0; this.candidateGesture=''; this.candidateSince=0;
      this.activeGesture=''; this.twoHandSpan=null; this.openPalmActionFired=false; this.pointActionFired=false; this.lastCircleTotal=0;
      this.pinchDebug={distance:null,state:'NO HAND',thumb:null,index:null,
        activationThreshold:this.pinchActivationThreshold*this.pinchDetectionSensitivity,
        releaseThreshold:this.pinchReleaseThreshold*this.pinchDetectionSensitivity};
      return this.finish({state:'READY',gesture:'NO HAND',detectedGesture:'NO GESTURE',stableGesture:'',stable:false,confidence:0,activationDelayMs:null,action:'Waiting for a hand',actionApplied:false,handCount:0});
    }

    this.handLossSince=null;

    if (hands.length !== 1 && hands.length !== 2) {
      this.stopActive(time,''); this.endPinch(time); this.candidateGesture=''; this.activeGesture='';
      return this.finish({state:'READY',gesture:'UNSUPPORTED HAND COUNT',detectedGesture:'UNSUPPORTED HAND COUNT',stableGesture:'',stable:false,confidence:0,activationDelayMs:null,action:'Use one or two hands',actionApplied:false,handCount:hands.length});
    }

    const profiles=hands.map((hand,index)=>this.handProfile(this.filterHand(hand,index)));
      const pinchDistanceRatio=profiles.length ? (Number.isFinite(profiles[0].pinchRatio)?profiles[0].pinchRatio:this.pinchRatio(profiles[0].hand,profiles[0].scale)) : null;
      this.pinchDebug={distance:pinchDistanceRatio,state:profiles.length===1?'OPEN':'TWO HANDS',
        thumb:profiles.length===1?{x:profiles[0].hand[4].x,y:profiles[0].hand[4].y}:null,
        index:profiles.length===1?{x:profiles[0].hand[8].x,y:profiles[0].hand[8].y}:null,
        activationThreshold:this.pinchActivationThreshold*this.pinchDetectionSensitivity,
        releaseThreshold:this.pinchReleaseThreshold*this.pinchDetectionSensitivity};
      const basePose=profiles.length===1 ? this.classifyPose(profiles[0],time) : null;
    if (profiles.length===1) this.updatePose(basePose?.name || '',time);
    profiles.forEach(profile=>this.addSample(profile,time,profiles.length===1 ? basePose?.name || '' : 'TWO HANDS'));

    let name='', confidence=0, payload={}, command='', action='', actionApplied=null, continuous='';
    let pinchMoveData=null;
    let elapsed=time-(this.poseCandidate ? this.poseSince : time);

    if (profiles.length===2) {
      const [a,b]=profiles;
      const bothOpenPose=this.openConfidence(a)>=this.confidenceThreshold && this.openConfidence(b)>=this.confidenceThreshold;
      const bothOpen=this.isEnabled('TWO OPEN PALMS') && bothOpenPose;
      const twoHandPinchThreshold=this.pinchActivationThreshold*this.pinchDetectionSensitivity*1.4;
      const bothPinched=this.isEnabled('TWO-HAND SPREAD') || this.isEnabled('TWO-HAND CLOSE')
        ? a.pinchRatio<twoHandPinchThreshold && b.pinchRatio<twoHandPinchThreshold : false;
      const span=this.distance(a.palm,b.palm)/Math.max(.025,(a.scale+b.scale)/2);
      this.spanHistory.push({time,span}); while(this.spanHistory.length && time-this.spanHistory[0].time>800)this.spanHistory.shift();
      const old=this.spanHistory.find(sample=>time-sample.time>=160) || this.spanHistory[0];
      const delta=old ? span-old.span : 0;
      const dynamic=old && Math.abs(delta)>.09 && Math.abs(delta)/Math.max(.08,(time-old.time)/1000)>.23;
      if ((bothOpenPose || bothPinched) && dynamic) {
        this.updatePose('TWO HANDS MOVING',time); elapsed=time-this.poseSince;
        name=delta>0 ? 'TWO-HAND SPREAD' : 'TWO-HAND CLOSE'; confidence=clamp(.62+Math.min(.33,(Math.abs(delta)-.09)*1.5));
        const stepDelta=span-(this.twoHandSpan ?? span);
        payload={delta:stepDelta,travel:delta,span}; continuous='TWO_HAND_DISTANCE_ZOOM'; action=delta>0?'Two-hand spread: zoom in':'Two-hand close: zoom out';
      } else if (bothOpen) {
        this.updatePose('TWO OPEN PALMS',time); elapsed=time-this.poseSince;
        name='TWO OPEN PALMS'; confidence=Math.min(this.openConfidence(a),this.openConfidence(b));
        action='Hold both open palms to reset the camera view';
      } else this.updatePose('TWO HANDS',time);
      this.twoHandSpan=span;
      this.endPinch(time);
    } else {
      this.spanHistory=[]; this.twoHandSpan=null;
      const profile=profiles[0], base=basePose?.name || '';
      const swipe=base==='OPEN PALM' && this.isEnabled('HAND SWIPE') ? this.detectSwipe() : null;
      const circle=base==='POINTING' && this.isEnabled('CIRCULAR FINGER MOTION') ? this.detectCircle() : null;
      const circling=base==='POINTING' && this.isEnabled('CIRCULAR FINGER MOTION') && this.isCircleInProgress();
      const vertical=base==='POINTING' && this.isEnabled('FINGER UP/DOWN') && !circling ? this.detectVerticalPoint() : null;
      const pinch=base==='PINCH';
      let isDouble=false;
      if (pinch && !this.pinchActive && time-this.lastPinchReleaseAt<=this.doublePinchWindowMs && this.isEnabled('DOUBLE PINCH')) isDouble=true;

      if (isDouble) { name='DOUBLE PINCH'; confidence=basePose.confidence; action='Double pinch: select and confirm'; this.doublePinchActive=true; }
      else if (pinch) { name='PINCH'; confidence=basePose.confidence; action=this.isEnabled('PINCH')?'Pinch to grab/select':'Pinch registered for double-pinch detection'; }
      else if (swipe) { name='HAND SWIPE'; confidence=swipe.confidence; command=swipe.direction==='SWIPE LEFT'?'HAND SWIPE LEFT':'HAND SWIPE RIGHT'; payload=swipe; action=`Hand swipe ${swipe.direction==='SWIPE LEFT'?'left':'right'}: change viewing angle`; }
      else if (circle) { name='CIRCULAR FINGER MOTION'; confidence=circle.confidence; payload=circle; continuous='CIRCULAR_MECHANICAL_INPUT'; action=`Circular finger motion ${circle.direction.toLowerCase()}`; }
      else if (vertical) { name=vertical.name; confidence=vertical.confidence; payload=vertical; continuous='FINGER_SLIDE'; action=`Finger ${vertical.name==='FINGER UP'?'up':'down'}: move supported sliding part`; }
      else if (circling) { name=''; confidence=0; this.pointActionFired=true; action='Circular motion in progress'; }
      else if (base==='OPEN PALM') {
        name=elapsed>=this.palmHoldMs && this.isEnabled('PALM HOLD') ? 'PALM HOLD' : this.isEnabled('OPEN PALM') ? 'OPEN PALM' : '';
        confidence=basePose.confidence; action=name==='PALM HOLD'?'Palm hold: mechanism running while held':'Open palm: pause/release';
      } else if (base==='POINTING') {
        name=elapsed>=this.pointingHoldMs && this.isPointingStill() && this.isEnabled('HOLD POINTING') ? 'HOLD POINTING' : this.isEnabled('POINTING') ? 'POINTING' : '';
        confidence=basePose.confidence; action=name==='HOLD POINTING'?'Hold pointing: detailed component information':'Pointing: inspect component';
      } else if (base==='THREE-FINGER HOLD') {
        name=elapsed>=this.threeFingerHoldMs ? 'THREE-FINGER HOLD' : 'THREE-FINGER HOLD';
        confidence=basePose.confidence; action='Three-finger hold: enter Learn Mode';
      } else if (base) { name=base; confidence=basePose.confidence; }

      if (name==='PINCH' || name==='DOUBLE PINCH') {
        if (!this.pinchActive) {
          this.pinchActive=true; this.pinchOrigin={x:profile.hand[8].x,y:profile.hand[8].y}; this.lastPinchCursor={...this.pinchOrigin};
          this.pinchCommandFired=false; this.pinchPendingGesture=name; this.pinchCommandAttemptedAt=null; this.lastPinchAttemptCursor=null; this.lastPinchReleaseApplied=false; this.pinchMovedSinceStart=false;
        }
        const cursor={x:profile.hand[8].x,y:profile.hand[8].y};
        const dx=cursor.x-(this.lastPinchCursor?.x ?? cursor.x), dy=cursor.y-(this.lastPinchCursor?.y ?? cursor.y);
        const distance=this.distance(cursor,this.pinchOrigin || cursor);
        if (name==='PINCH' && distance>PINCH_DRAG_START_DISTANCE && Math.hypot(dx,dy)>PINCH_DRAG_MIN_FRAME_DELTA) {
          this.pinchMovedSinceStart=true;
          pinchMoveData={x:cursor.x,y:cursor.y,dx,dy,amount:distance,scale:profile.scale};
          name='PINCH MOVEMENT'; action='Pinch movement: dragging selected component';
        }
        this.lastPinchCursor=cursor;
      } else if (this.pinchActive) this.endPinch(time);
    }

    if (name==='OPEN PALM' && this.lastPinchReleaseApplied) {
      actionApplied=true; this.lastPinchReleaseApplied=false; this.openPalmActionFired=true;
    }

    if (name && !this.isEnabled(name)) name='';
    const stable=this.stabilize(name,confidence,time,elapsed);
    const previous=this.activeGesture;
    if (previous && (!stable || previous!==name)) this.stopActive(time,stable?name:'');
    if (!stable) this.activeGesture='';
    else this.activeGesture=name;

    if (profiles.length===1) {
      this.pinchDebug.state=basePose?.name==='PINCH'
        ? this.pinchReleaseSince!==null ? 'RELEASING' : stable ? 'ACTIVE' : 'ACTIVATING'
        : this.pinchActive ? 'RELEASING' : 'OPEN';
    }

    if (stable) {
      if (this.pinchActive && !this.pinchCommandFired) {
        const eventName=this.pinchPendingGesture==='DOUBLE PINCH'?'DOUBLE PINCH':'PINCH';
        const cursor={x:profiles[0].hand[8].x,y:profiles[0].hand[8].y};
        const firstAttempt=this.pinchCommandAttemptedAt===null;
        const movedAfterMiss=this.pinchPendingGesture==='PINCH' && this.distance(cursor,this.lastPinchAttemptCursor || this.pinchOrigin)>PINCH_SELECTION_RETRY_DISTANCE;
        const retryReady=movedAfterMiss && time-this.pinchCommandAttemptedAt>=100;
        if (firstAttempt || retryReady) {
          if(firstAttempt)this.traceInteraction('PINCH_ACTIVE',time,{gesture:eventName,cursor:{...cursor},poseElapsedMs:Math.max(0,time-this.poseSince)});
          const attemptName=eventName==='PINCH'?(firstAttempt?'SELECTION_ATTEMPT':'SELECTION_RETRY'):'DOUBLE_PINCH_CONFIRM_ATTEMPT';
          this.traceInteraction(attemptName,time,{gesture:eventName,cursor:{...cursor},movedAfterMiss});
          const applied=firstAttempt
            ? eventName==='PINCH'
              ? this.onCommand('PINCH',cursor)===true
              : this.callCommand(eventName,{},time)
            : this.onCommand('PINCH',cursor)===true;
          this.pinchCommandAttemptedAt=time; this.lastPinchAttemptCursor=cursor;
          this.pinchCommandFired=applied;
          actionApplied=applied || actionApplied===true;
        }
      }
      if (pinchMoveData && name==='PINCH MOVEMENT') {
        this.traceInteraction('PINCH_MOVE_SIGNAL',time,{distanceFromOrigin:pinchMoveData.amount,frameDelta:Math.hypot(pinchMoveData.dx,pinchMoveData.dy)});
        actionApplied=this.onContinuous('PINCH_MOVE',pinchMoveData)===true || actionApplied===true;
      }
      if (name==='OPEN PALM' && previous!==name && !this.openPalmActionFired) {
        actionApplied=this.callCommand('OPEN PALM',{},time); this.openPalmActionFired=true;
      }
      if (command && previous!==name) actionApplied=this.callCommand(command,payload,time,command);
      if (name==='THUMBS UP' && previous!==name) actionApplied=this.callCommand('THUMBS UP',{},time);
      if (name==='POINTING' && !this.pointActionFired && this.isPointingStill()) {
        actionApplied=this.callCommand('POINTING',{x:profiles[0]?.hand[8].x,y:profiles[0]?.hand[8].y},time); this.pointActionFired=true;
      }
      if (name==='HOLD POINTING' && previous!==name) actionApplied=this.callCommand('HOLD POINTING',{x:profiles[0]?.hand[8].x,y:profiles[0]?.hand[8].y},time);
      if (name==='PALM HOLD' && previous!==name) actionApplied=this.callCommand('PALM HOLD START',{},time);
      if (name==='TWO OPEN PALMS' && previous!==name) actionApplied=this.callCommand('TWO OPEN PALMS',{},time);
      if (name==='THREE-FINGER HOLD' && previous!==name) actionApplied=this.callCommand(name,{},time);
      if (name==='THUMB-LITTLE-FINGER' && previous!==name) actionApplied=this.callCommand(name,{},time);
      if (name==='FREE 360 ORBIT' && previous!==name) {
        this.freeOrbitStarted=this.callCommand('FREE 360 ORBIT START',{},time,'FREE 360 ORBIT');
        actionApplied=this.freeOrbitStarted || actionApplied===true;
      }

      if (continuous==='TWO_HAND_DISTANCE_ZOOM') actionApplied=this.onContinuous(continuous,payload)===true || actionApplied===true;
      if (continuous==='CIRCULAR_MECHANICAL_INPUT') {
        const deltaAngle=previous===name ? payload.step : payload.sweep;
        if (Number.isFinite(deltaAngle) && Math.abs(deltaAngle)>.001) actionApplied=this.onContinuous(continuous,{deltaAngle,direction:payload.direction})===true || actionApplied===true;
      }
      if (continuous==='FINGER_SLIDE') actionApplied=this.onContinuous(continuous,payload)===true || actionApplied===true;
      if (name==='FIST' && previous===name && this.lastPalm) {
        const palm=profiles[0].palm, dx=(palm.x-this.lastPalm.x)/profiles[0].scale, dy=(palm.y-this.lastPalm.y)/profiles[0].scale;
        if (Math.hypot(dx,dy)>.002) actionApplied=this.onContinuous('FIST_ROTATE',{dx,dy})===true || actionApplied===true;
      }
      if (name==='TWO FINGERS' && previous===name && this.lastPalm) {
        const palm=profiles[0].palm, dx=palm.x-this.lastPalm.x, dy=palm.y-this.lastPalm.y;
        if (Math.hypot(dx,dy)>.00035) actionApplied=this.onContinuous('TWO_FINGER_PAN',{dx,dy})===true || actionApplied===true;
      }
      if (name==='FREE 360 ORBIT' && this.freeOrbitStarted && previous===name && this.lastPalm && time-this.lastFreeOrbitUpdateAt>=24) {
        const palm=profiles[0].palm, scale=profiles[0].scale;
        const dx=(palm.x-this.lastPalm.x)/scale, dy=(palm.y-this.lastPalm.y)/scale;
        this.lastFreeOrbitUpdateAt=time;
        if (Math.hypot(dx,dy)>.0015) actionApplied=this.onContinuous('FREE_360_ORBIT',{dx,dy})===true || actionApplied===true;
      }
    }

    if (basePose?.name!=='OPEN PALM') this.openPalmActionFired=false;
    if (basePose?.name!=='POINTING') this.pointActionFired=false;
    if (profiles.length===1) this.lastPalm=profiles[0].palm;
    const stableName=stable ? name : '';
    const display=stable ? name : name ? `DETECTING ${name}` : 'NO GESTURE';
    const delay=stable ? Math.max(0,time-this.poseSince) : null;
    const nextAction=action || (stable ? `${name} active` : name ? `Stabilizing ${name}` : 'No supported gesture detected');
    const result=this.finish({state:stable?`ACTIVE ${name}`:name?`STABILIZING ${name}`:'READY',gesture:display,detectedGesture:name||'NO GESTURE',stableGesture:stableName,stable,
      confidence:stable||name?clamp(.5+(confidence-.5)*this.gestureSensitivity):0,activationDelayMs:delay,action:nextAction,actionApplied,handCount:hands.length,
      direction:payload?.direction||this.lastDirection||'',pose:basePose?.name||'',fingers:profiles[0]?.fingers||[]});
    this.lastDirection=payload?.direction||this.lastDirection;
    return result;
  }

  openConfidence(profile) {
    const f=profile.fingers, t=profile.thumb;
    return this.confidenceScore([f[0].extendedConfidence,f[1].extendedConfidence,f[2].extendedConfidence,f[3].extendedConfidence,t.extendedConfidence,.5+.5*profile.facing]);
  }
}
