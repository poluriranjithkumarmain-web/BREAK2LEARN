export const HAND_TRACKING_PROFILES = Object.freeze([
  Object.freeze({id:'640x480',label:'640 × 480 baseline',maxWidth:640,maxHeight:480}),
  Object.freeze({id:'512x384',label:'512 × 384',maxWidth:512,maxHeight:384}),
  Object.freeze({id:'448x336',label:'448 × 336',maxWidth:448,maxHeight:336}),
  Object.freeze({id:'320x240',label:'320 × 240',maxWidth:320,maxHeight:240}),
  Object.freeze({id:'256x192',label:'256 × 192',maxWidth:256,maxHeight:192})
]);

export const HAND_TRACKING_DELEGATES = Object.freeze(['CPU','GPU']);
export const HAND_BENCHMARK_WARMUP_FRAMES = 5;
export const HAND_BENCHMARK_SAMPLE_COUNT = 20;
export const HAND_BENCHMARK_MIN_DETECTION_RATE = .75;
export const HAND_BENCHMARK_MIN_CURSOR_RATE_GAIN = .10;
export const HAND_BENCHMARK_MIN_CURSOR_RATE_GAIN_HZ = .5;
export const HAND_GPU_TRIAL_NO_HAND_STREAK_LIMIT = 8;

export function normalizeHandTrackingConfig(config={}) {
  const profile=HAND_TRACKING_PROFILES.find(item=>item.id===config.profileId)||HAND_TRACKING_PROFILES[0];
  return {profileId:profile.id,delegate:HAND_TRACKING_DELEGATES.includes(config.delegate)?config.delegate:'CPU',
    numHands:config.numHands===1?1:2};
}

export function singleHandGpuOptimizationConfigs() {
  return [
    normalizeHandTrackingConfig({profileId:'640x480',delegate:'GPU',numHands:2}),
    ...['640x480','512x384','448x336'].map(profileId=>normalizeHandTrackingConfig({profileId,delegate:'GPU',numHands:1}))
  ];
}

export function handInputDimensions(sourceWidth,sourceHeight,profile) {
  const width=Number(sourceWidth),height=Number(sourceHeight);
  const maxWidth=Number(profile?.maxWidth),maxHeight=Number(profile?.maxHeight);
  if(!(width>0&&height>0&&maxWidth>0&&maxHeight>0))return null;
  const scale=Math.min(1,maxWidth/width,maxHeight/height);
  return {width:Math.max(1,Math.round(width*scale)),height:Math.max(1,Math.round(height*scale))};
}

export function summarizeHandBenchmarkSamples(samples,expectedSamples=HAND_BENCHMARK_SAMPLE_COUNT) {
  const valid=(samples||[]).filter(sample=>Number.isFinite(sample.inferenceMs));
  if(!valid.length)return {sampleCount:0,averageMs:null,p95Ms:null,maxMs:null,detectionRate:0,reliable:false};
  const values=valid.map(sample=>sample.inferenceMs).sort((a,b)=>a-b);
  const averageMs=values.reduce((sum,value)=>sum+value,0)/values.length;
  const detectionRate=valid.filter(sample=>sample.hands>0).length/valid.length;
  const hasCursorSamples=valid.some(sample=>typeof sample.cursorAvailable==='boolean'||typeof sample.cursorUpdate==='boolean');
  const cursorDetectionRate=valid.filter(sample=>typeof sample.cursorAvailable==='boolean'
    ?sample.cursorAvailable:sample.cursorUpdate===true).length/valid.length;
  return {sampleCount:valid.length,averageMs,p95Ms:values[Math.max(0,Math.ceil(values.length*.95)-1)],
    maxMs:values[values.length-1],detectionRate,
    cursorDetectionRate:hasCursorSamples?cursorDetectionRate:null,
    reliable:valid.length>=expectedSamples&&detectionRate>=HAND_BENCHMARK_MIN_DETECTION_RATE
      &&(!hasCursorSamples||cursorDetectionRate>=HAND_BENCHMARK_MIN_DETECTION_RATE)};
}

export function evaluateHandGpuTrialWindow(samples=[],consecutiveNoHands=0) {
  const stats=summarizeHandBenchmarkSamples(samples);
  const complete=stats.sampleCount>=HAND_BENCHMARK_SAMPLE_COUNT;
  const noHandStreakFailed=consecutiveNoHands>=HAND_GPU_TRIAL_NO_HAND_STREAK_LIMIT;
  return {stats,complete,reliable:complete&&stats.reliable,
    failed:noHandStreakFailed||(complete&&!stats.reliable),
    reason:noHandStreakFailed?'no hand landmarks in 8 consecutive GPU frames'
      :complete&&!stats.reliable?'GPU hand or usable-cursor detection fell below 75%':''};
}

export function chooseReliableCursorRateImprovement(results=[],baselineResult=null) {
  if(!baselineResult?.stats?.reliable||!Number.isFinite(baselineResult.cursorUpdateHz))return null;
  const minimumCursorRate=Math.max(
    baselineResult.cursorUpdateHz*(1+HAND_BENCHMARK_MIN_CURSOR_RATE_GAIN),
    baselineResult.cursorUpdateHz+HAND_BENCHMARK_MIN_CURSOR_RATE_GAIN_HZ
  );
  return results.filter(item=>item!==baselineResult&&item?.stats?.reliable
      &&Number.isFinite(item.cursorUpdateHz)&&item.cursorUpdateHz>=minimumCursorRate)
    .sort((left,right)=>right.cursorUpdateHz-left.cursorUpdateHz
      ||left.stats.p95Ms-right.stats.p95Ms||left.stats.averageMs-right.stats.averageMs)[0]||null;
}
