// Listening: turns what he says into text using Chrome's speech recognition.
window.ReciteEar = (() => {
  'use strict';
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const FATAL = ['not-allowed', 'service-not-allowed', 'audio-capture', 'network', 'language-not-supported'];

  const ERROR_HELP = {
    'not-allowed': 'The microphone is blocked. Click the lock or microphone icon in the address bar and allow the microphone, then try again.',
    'service-not-allowed': 'Speech recognition is turned off on this device. You can type your answer instead.',
    'audio-capture': 'No microphone was found. Plug one in or check the sound settings, then try again.',
    network: 'Speech recognition needs the internet and could not connect. Check the Wi-Fi and try again.',
    'language-not-supported': 'This browser cannot recognise Chinese speech. Try Google Chrome, or type your answer instead.',
    stalled: 'The microphone keeps stopping. Try again, or type your answer instead.',
  };

  // Start listening. Chrome stops by itself after a pause, so sessions are
  // restarted and joined together until stop() is called.
  //   onUpdate(settledText, stillChangingText)
  //   onError(message)
  const listen = ({ lang, onUpdate, onError }) => {
    let committed = '';
    let sessionFinal = '';
    let interim = '';
    let wantStop = false;
    let failed = false;
    let quickEnds = 0;
    let recognition = null;
    let resolveStop = null;

    const startSession = () => {
      const startedAt = Date.now();
      recognition = new Recognition();
      recognition.lang = lang;
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;

      recognition.onresult = (event) => {
        sessionFinal = '';
        interim = '';
        for (let i = 0; i < event.results.length; i += 1) {
          const result = event.results[i];
          if (result.isFinal) sessionFinal += result[0].transcript;
          else interim += result[0].transcript;
        }
        onUpdate(committed + sessionFinal, interim);
      };

      recognition.onerror = (event) => {
        if (FATAL.includes(event.error)) failed = event.error;
      };

      recognition.onend = () => {
        committed += sessionFinal;
        sessionFinal = '';
        quickEnds = Date.now() - startedAt < 400 ? quickEnds + 1 : 0;
        if (!failed && quickEnds >= 5) failed = 'stalled';
        if (failed) {
          if (!wantStop) onError(ERROR_HELP[failed] || 'Speech recognition stopped unexpectedly.');
          if (resolveStop) resolveStop(committed);
          return;
        }
        if (wantStop) {
          if (resolveStop) resolveStop(committed + interim);
          return;
        }
        interim = '';
        startSession();
      };

      try {
        recognition.start();
      } catch (error) {
        failed = 'stalled';
        onError(ERROR_HELP.stalled);
      }
    };

    startSession();

    return {
      // Stop and get everything that was heard.
      stop: () =>
        new Promise((resolve) => {
          if (failed) {
            resolve(committed);
            return;
          }
          wantStop = true;
          resolveStop = resolve;
          try {
            recognition.stop();
          } catch (error) {
            resolve(committed + sessionFinal + interim);
          }
          // If Chrome never reports the end, do not leave him waiting.
          setTimeout(() => resolve(committed + sessionFinal + interim), 2500);
        }),
      cancel: () => {
        wantStop = true;
        try {
          recognition.abort();
        } catch (error) {
          // already stopped
        }
      },
    };
  };

  return { supported: Boolean(Recognition), listen };
})();
