let detector = null;
let activeGeneration = 0;
let moduleSource = '';
let activeDelegate = 'CPU';
let activeNumHands = 2;

self.onmessage = async event => {
  const message = event.data || {};
  if (message.type === 'init') {
    activeGeneration = message.requestGeneration;
    const delegate=message.delegate==='GPU'?'GPU':'CPU';
    activeDelegate=delegate;
    activeNumHands=message.numHands===1?1:2;
    try {
      const failures = [];
      for (const source of message.sources || []) {
        if (activeGeneration !== message.requestGeneration) return;
        try {
          const module = await import(source.bundle);
          const vision = await module.FilesetResolver.forVisionTasks(source.wasm,true);
          const options={
            baseOptions: {modelAssetPath: message.modelAssetPath,delegate},
            runningMode: 'VIDEO', numHands: activeNumHands,
            minHandDetectionConfidence: .6,
            minHandPresenceConfidence: .55,
            minTrackingConfidence: .55
          };
          if(delegate==='GPU') {
            if(typeof OffscreenCanvas!=='function')throw new Error('GPU delegate requires OffscreenCanvas in this browser worker.');
            options.canvas=new OffscreenCanvas(1,1);
          }
          detector = await module.HandLandmarker.createFromOptions(vision, options);
          if (activeGeneration !== message.requestGeneration) {
            detector.close(); detector = null; return;
          }
          moduleSource = source.name;
          self.postMessage({type: 'ready', requestGeneration: activeGeneration, source: moduleSource, delegate,numHands:activeNumHands});
          return;
        } catch (error) {
          try { detector?.close(); } catch {}
          detector = null;
          failures.push(`${source.name}: ${(error?.message || String(error)).slice(0, 180)}`);
        }
      }
      throw new Error(`MediaPipe failed via configured sources. ${failures.join(' | ')}`);
    } catch (error) {
      self.postMessage({type: 'init-error', requestGeneration: message.requestGeneration,
        error: error?.message || String(error)});
    }
    return;
  }
  if (message.type === 'close') {
    activeGeneration++;
    try { detector?.close(); } catch {}
    detector = null;
    self.close();
    return;
  }
  if (message.type !== 'frame' || !detector || message.requestGeneration !== activeGeneration) {
    message.bitmap?.close?.();
    return;
  }
  const started = performance.now();
  const workerStartedAt = performance.timeOrigin + started;
  const inputWidth=message.bitmap.width||0,inputHeight=message.bitmap.height||0;
  try {
    const result = detector.detectForVideo(message.bitmap, message.timestamp);
    const finished = performance.now();
    const inferenceMs = finished - started;
    self.postMessage({type: 'result', requestGeneration: activeGeneration,
      sequence: message.sequence, timestamp: message.timestamp, inferenceMs,
      workerStartedAt, workerFinishedAt: performance.timeOrigin + finished,
      inputWidth,inputHeight,delegate:activeDelegate,numHands:activeNumHands,
      cursorCapture: message.cursorCapture || null,
      landmarks: result.landmarks || [], handedness: result.handedness || result.handednesses || []});
  } catch (error) {
    self.postMessage({type: 'frame-error', requestGeneration: activeGeneration,
      sequence: message.sequence, error: error?.message || String(error)});
  } finally {
    message.bitmap?.close?.();
  }
};
