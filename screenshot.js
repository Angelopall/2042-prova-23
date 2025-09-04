document.addEventListener('DOMContentLoaded', function() {
  const actionButton = document.getElementById('action-button');
  const notification = document.getElementById('notification');
  const aScene = document.querySelector('a-scene');

  let pressTimer, mediaRecorder, recordedChunks = [], isRecording = false, videoElement;

  // Canvas finale per foto/video
  const finalCanvas = document.createElement('canvas');
  const ctx = finalCanvas.getContext('2d');

  // HiDPI sul renderer appena pronto
  const onSceneLoaded = () => {
    try {
      if (AFRAME.scenes[0] && AFRAME.scenes[0].renderer) {
        AFRAME.scenes[0].renderer.setPixelRatio(window.devicePixelRatio || 1);
      }
    } catch (e) {}
  };
  if (aScene.hasLoaded) onSceneLoaded(); else aScene.addEventListener('loaded', onSceneLoaded);

  window.onerror = function(message, source, lineno, colno) {
    notification.style.display = 'block';
    notification.textContent = `Error: ${message} (${lineno}:${colno})`;
  };

  // Helpers
  const findVideoEl = () => document.querySelector('video');
  const isIOS = () =>
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  const createCanvasWithScreenshot = async (aframeCanvas) => {
    let screenshotCanvas = document.querySelector('#screenshotCanvas');
    if (!screenshotCanvas) {
      screenshotCanvas = document.createElement('canvas');
      screenshotCanvas.id = 'screenshotCanvas';
      screenshotCanvas.hidden = true;
      document.body.appendChild(screenshotCanvas);
    }
    screenshotCanvas.width = aframeCanvas.width;
    screenshotCanvas.height = aframeCanvas.height;
    const ctxScreenshot = screenshotCanvas.getContext('2d');
    ctxScreenshot.drawImage(aframeCanvas, 0, 0);
    return screenshotCanvas;
  };

  // ========== Salvataggio ==========
  async function saveImage(blob, filename) {
    // 1) Web Share API con file (apre "Salva immagine" su mobile)
    try {
      const file = new File([blob], filename, { type: blob.type || 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: 'AR photo' });
        return;
      }
    } catch (_) {}
    // 2) Fallback download
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.click();
    URL.revokeObjectURL(url);
  }

  async function saveVideo(blob, filename) {
    const url = URL.createObjectURL(blob);

    // iOS: apri direttamente il file video (player nativo di Safari)
    if (isIOS()) {
      const w = window.open(url, '_blank', 'noopener,noreferrer');
      if (!w) window.location.href = url; // fallback se popup bloccato
      showNotification('Apri la nuova scheda → Condividi → Salva video');
      return;
    }

    // Android / desktop: prova Web Share API con file
    try {
      const file = new File([blob], filename, { type: blob.type || 'video/mp4' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: 'AR video' });
        return;
      }
    } catch (_) {}

    // Fallback download
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.click();
    URL.revokeObjectURL(url);
  }
  // =================================

  // Press breve = foto, lunga = video
  const pressDelay = 500;
  actionButton.addEventListener('touchstart', () => { pressTimer = setTimeout(startRecording, pressDelay); });
  actionButton.addEventListener('touchend', () => { clearTimeout(pressTimer); isRecording ? stopRecording() : screenshot(); });
  actionButton.addEventListener('mousedown', () => { pressTimer = setTimeout(startRecording, pressDelay); });
  actionButton.addEventListener('mouseup', () => { clearTimeout(pressTimer); isRecording ? stopRecording() : screenshot(); });

  function stopRecording() {
    if (mediaRecorder && isRecording) {
      mediaRecorder.stop();
      isRecording = false;
      actionButton.classList.remove('recording');
    }
  }

  function drawFrame() {
    // Compositing: prima video camera, poi overlay 3D
    ctx.drawImage(videoElement, 0, 0, finalCanvas.width, finalCanvas.height);
    ctx.drawImage(aScene.canvas, 0, 0, finalCanvas.width, finalCanvas.height);
    if (isRecording) requestAnimationFrame(drawFrame);
  }

  function pickBestMime() {
    const prefs = ['video/mp4;codecs=h264', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/mp4', 'video/webm'];
    for (const t of prefs) {
      if (!MediaRecorder.isTypeSupported || MediaRecorder.isTypeSupported(t)) return t;
    }
    return '';
  }

  async function startRecording() {
    try {
      videoElement = findVideoEl();
      if (!videoElement) throw new Error('AR video stream not found.');

      finalCanvas.width = videoElement.videoWidth || 1280;
      finalCanvas.height = videoElement.videoHeight || 720;

      // Canvas capture a 30fps per stabilità
      const stream = finalCanvas.captureStream(30);
      const mimeType = pickBestMime();
      mediaRecorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recordedChunks = [];

      mediaRecorder.ondataavailable = e => { if (e.data.size > 0) recordedChunks.push(e.data); };

      // Limite durata per evitare file enormi su mobile (puoi cambiare)
      const MAX_MS = 20_000;
      const stopTimer = setTimeout(() => { if (isRecording) stopRecording(); }, MAX_MS);

      mediaRecorder.onstop = async () => {
        clearTimeout(stopTimer);
        const type = mediaRecorder.mimeType || mimeType || 'video/webm';
        const ext = type.includes('mp4') ? 'mp4' : 'webm';
        const blob = new Blob(recordedChunks, { type });
        await saveVideo(blob, `ar-video-${Date.now()}.${ext}`);
        actionButton.classList.remove('recording');
      };

      isRecording = true;
      actionButton.classList.add('recording');
      drawFrame();
      mediaRecorder.start();
    } catch (error) {
      showNotification(`Error: ${error.message}`);
    }
  }

  function showNotification(message) {
    notification.textContent = message;
    notification.style.display = 'block';
    setTimeout(() => { notification.style.display = 'none'; }, 3200);
  }

  async function screenshot() {
    stopRecording();
    try {
      // 1) stream camera
      videoElement = findVideoEl();
      if (!videoElement || !videoElement.srcObject) throw new Error('Camera stream not found');
      const track = videoElement.srcObject.getVideoTracks()[0];

      // 2) render overlay 3D (un frame) e prendi canvas
      aScene.render(AFRAME.scenes[0].object3D, AFRAME.scenes[0].camera);
      const overlayCanvas = await createCanvasWithScreenshot(aScene.canvas);

      // 3) background full-res via ImageCapture se possibile
      let bgBitmap = null;
      if ('ImageCapture' in window) {
        try {
          const ic = new ImageCapture(track);
          const photoBlob = await ic.takePhoto();
          bgBitmap = await createImageBitmap(photoBlob);
        } catch (e) { /* fallback */ }
      }

      if (bgBitmap) {
        finalCanvas.width = bgBitmap.width;
        finalCanvas.height = bgBitmap.height;
        ctx.drawImage(bgBitmap, 0, 0);
      } else {
        const vw = videoElement.videoWidth || 1280;
        const vh = videoElement.videoHeight || 720;
        finalCanvas.width = vw; finalCanvas.height = vh;
        ctx.drawImage(videoElement, 0, 0, vw, vh);
      }

      // 4) overlay 3D scalato alle dimensioni finali
      ctx.drawImage(
        overlayCanvas,
        0, 0, overlayCanvas.width, overlayCanvas.height,
        0, 0, finalCanvas.width, finalCanvas.height
      );

      // 5) salva
      const d = new Date();
      const name = `ar-screenshot-${d.getFullYear()}-${d.getMonth()+1}-${d.getDate()}_${d.getHours()}-${d.getMinutes()}-${d.getSeconds()}.png`;
      finalCanvas.toBlob(async (blob) => { await saveImage(blob, name); }, 'image/png');

    } catch (e) {
      console.error('Screenshot creation error:', e);
      showNotification('Error creating screenshot: ' + e.message);
    }
  }
});
