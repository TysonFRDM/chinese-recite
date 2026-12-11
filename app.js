// Screens: home, practice, editor, settings, and adding a shared set.
(() => {
  'use strict';
  const core = window.ReciteCore;
  const store = window.ReciteStore;
  const voice = window.ReciteVoice;
  const ear = window.ReciteEar;
  const app = document.getElementById('app');

  const HAN = /[㐀-鿿豈-﫿]/;
  const ICON = {
    speaker:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor"/><path d="M16 8.5a4.5 4.5 0 0 1 0 7M18.5 6a8 8 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    mic: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor"/><path d="M6 11a6 6 0 0 0 12 0M12 17v4M8.5 21h7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    stop: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/></svg>',
    check:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  };

  const esc = (value) =>
    String(value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

  const dotsHTML = (streak, goal) =>
    Array.from({ length: goal }, (_, i) => `<i class="dot${i < streak ? ' on' : ''}"></i>`).join('');

  const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

  const speedLabel = (speed) => `${Number(speed).toFixed(2).replace(/0$/, '')}×`;

  const speedSliderHTML = (speed) => `
    <label class="slider-row">
      <span class="slider-name">Voice speed</span>
      <span class="slider-end">Slow</span>
      <input type="range" data-speed min="${voice.MIN_RATE}" max="${voice.MAX_RATE}" step="0.05" value="${speed}" aria-label="Voice speed">
      <span class="slider-end">Fast</span>
      <output class="slider-value">${speedLabel(speed)}</output>
    </label>`;

  // Moving the slider changes the speed straight away, even mid-sentence.
  const wireSpeedSlider = (root) => {
    const onInput = (event) => {
      if (!event.target.matches('[data-speed]')) return;
      const speed = Number(event.target.value);
      store.updateSettings({ voiceSpeed: speed });
      voice.setRate(speed);
      const output = event.target.closest('.slider-row').querySelector('.slider-value');
      if (output) output.textContent = speedLabel(speed);
    };
    root.addEventListener('input', onInput);
    return () => root.removeEventListener('input', onInput);
  };

  let leaveScreen = null;

  // ----------------------------------------------------------------- home

  const showHome = () => {
    const { sets, settings } = store.state;
    const setHTML = (set) => `
      <section class="set">
        <div class="set-head">
          <h2 lang="zh-Hans">${esc(set.title)}</h2>
          <div class="set-links">
            <button class="link" data-share="${esc(set.id)}">Share</button>
            <a class="link" href="#edit-${esc(set.id)}">Edit</a>
          </div>
        </div>
        <div class="share-box" id="share-${esc(set.id)}" hidden></div>
        <div class="cards">
          ${set.passages
            .map((passage) => {
              const progress = store.progressFor(passage);
              const streak = Math.min(progress.streak, settings.goal);
              const note = progress.passedOff
                ? '<span class="badge">Passed off</span>'
                : progress.tries
                  ? `<span class="meta">${streak} in a row · best ${progress.best}</span>`
                  : '<span class="meta">Not started</span>';
              return `
                <a class="card${progress.passedOff ? ' done' : ''}" href="#p-${esc(passage.id)}">
                  <div class="card-top"><strong>${esc(passage.title)}</strong>${note}</div>
                  <p class="preview" lang="zh-Hans">${esc(Array.from(passage.text).slice(0, 26).join(''))}…</p>
                  <div class="dots small">${dotsHTML(streak, settings.goal)}</div>
                </a>`;
            })
            .join('')}
        </div>
      </section>`;

    app.innerHTML = `
      <header class="bar home-bar">
        <h1><span lang="zh-Hans">背书</span> Recite</h1>
        <nav>
          <a class="btn" href="#edit-new">+ New passages</a>
          <a class="btn quiet" href="#settings">Settings</a>
        </nav>
      </header>
      <main class="home">
        <p class="lede">${
          settings.checkMode === 'story'
            ? `Pick a passage. Listen, then tell the story back in Chinese — your own words are fine. Each try gets a score out of 10 for the names, places and facts you included, and the underlined vocabulary words must all be said. Characters disappear as you improve. Score ${settings.passMark} or higher ${settings.goal} times in a row to pass it off.`
            : `Pick a passage. Listen, say it back, and the characters disappear as you learn it. Say it perfectly ${settings.goal} times in a row to pass it off.`
        }</p>
        ${sets.length ? sets.map(setHTML).join('') : '<p class="empty">No passages yet. Add some with “New passages”.</p>'}
      </main>`;

    app.querySelectorAll('[data-share]').forEach((button) => {
      button.addEventListener('click', () => {
        const set = sets.find((item) => item.id === button.dataset.share);
        const box = document.getElementById(`share-${set.id}`);
        if (!box.hidden) {
          box.hidden = true;
          return;
        }
        const link = `${location.origin}${location.pathname}#add:${store.shareCode(set)}`;
        box.hidden = false;
        box.innerHTML = `
          <p>Open this link on another device to add this set there.</p>
          <div class="share-row"><input readonly value="${esc(link)}"><button class="btn">Copy</button></div>`;
        const input = box.querySelector('input');
        box.querySelector('button').addEventListener('click', async (event) => {
          input.select();
          try {
            await navigator.clipboard.writeText(link);
            event.target.textContent = 'Copied';
          } catch (error) {
            event.target.textContent = 'Press Ctrl+C';
          }
        });
      });
    });
  };

  // ------------------------------------------------------------- practice

  const showPractice = (set, passage) => {
    const { settings } = store.state;
    const chars = Array.from(passage.text);
    const spoken = new Set(core.hideablePositions(passage.text));
    const sentences = core.splitSentences(passage.text);
    const pinyin = core.pinyinFor(passage.text);
    // The vocabulary words he has to use, underlined like on the worksheet.
    const mustSay = core.mustSayPositions(passage);

    let phase = 'ready'; // ready | playing | listening | checking | result
    let heardThisRound = false;
    let listener = null;
    let lastResult = null;
    let typing = !ear.supported;
    let notice = ear.supported ? '' : 'This browser cannot listen to speech. Use Google Chrome for the microphone, or type your answer.';
    let confirmOverride = false;
    let spans = [];
    let nowIndex = -1;

    const passageHTML = (hidden, marks) =>
      chars
        .map((ch, i) => {
          if (ch === '\n') return '<br>';
          if (!spoken.has(i)) return `<span class="pn" data-i="${i}">${esc(ch)}</span>`;
          if (hidden.has(i) && !marks) return `<span class="ch blank" data-i="${i}"></span>`;
          const classes = ['ch'];
          if (mustSay.has(i)) classes.push('must');
          if (marks && marks[i]) classes.push(`m-${marks[i]}`);
          const withPinyin = settings.showPinyin && HAN.test(ch);
          const body = withPinyin ? `<ruby>${esc(ch)}<rt>${esc(pinyin[i])}</rt></ruby>` : esc(ch);
          return `<span class="${classes.join(' ')}" data-i="${i}">${body}</span>`;
        })
        .join('');

    const highlight = (index) => {
      if (spans[nowIndex]) spans[nowIndex].classList.remove('now');
      nowIndex = index;
      if (spans[index]) spans[index].classList.add('now');
    };

    const statusText = () => {
      if (phase === 'playing') return 'Listen and follow along with your eyes.';
      const story = settings.checkMode === 'story';
      if (phase === 'listening') return story ? 'I’m listening. Tell the story in Chinese, then press Done.' : 'I’m listening. Say the whole passage, then press Done.';
      if (phase === 'checking') return 'Checking…';
      if (phase === 'ready' && settings.mustListen && !heardThisRound) return 'First, listen to the whole passage.';
      if (phase === 'ready' && story) return typing ? 'Your turn! Type the story in Chinese — your own words are fine.' : 'Your turn! Press the microphone and tell the story — your own words are fine.';
      if (phase === 'ready') return typing ? 'Your turn! Type the whole passage from memory.' : 'Your turn! Press the microphone and say the whole passage.';
      return '';
    };

    const controlsHTML = () => {
      if (phase === 'playing') {
        return `<button class="big" data-do="stopListen">${ICON.stop}<span>Stop</span></button>`;
      }
      if (phase === 'listening') {
        return `<button class="big go pulse" data-do="finishSpeak">${ICON.check}<span>Done</span></button>
                <button class="big quiet" data-do="cancelSpeak"><span>Cancel</span></button>`;
      }
      if (phase === 'checking' || phase === 'result') return '';
      const mustListenFirst = settings.mustListen && !heardThisRound;
      const listenButton = `<button class="big${mustListenFirst ? ' go' : ''}" data-do="listen">${ICON.speaker}<span>${heardThisRound ? 'Listen again' : 'Listen'}</span></button>`;
      if (typing) {
        return `${listenButton}
          <div class="typing">
            <textarea id="typed" lang="zh-Hans" rows="3" placeholder="Type the passage here in Chinese" ${mustListenFirst ? 'disabled' : ''}></textarea>
            <div class="typing-row">
              <button class="btn go" data-do="checkTyped" ${mustListenFirst ? 'disabled' : ''}>Check</button>
            </div>
            <p class="fine">No Chinese keyboard? A grown-up can listen and mark it:
              <button class="link" data-do="markRight" ${mustListenFirst ? 'disabled' : ''}>Said it perfectly</button> ·
              <button class="link" data-do="markWrong" ${mustListenFirst ? 'disabled' : ''}>Not yet</button></p>
          </div>`;
      }
      return `${listenButton}
        <button class="big${mustListenFirst ? '' : ' go'}" data-do="speak" ${mustListenFirst ? 'disabled' : ''}>${ICON.mic}<span>My turn</span></button>`;
    };

    const resultHTML = () => {
      if (phase !== 'result' || !lastResult) return '';
      const { grade, heard, after, justPassedOff, overridden, manual } = lastResult;
      const total = spoken.size;
      const hiddenNext = Math.min(total, after.level * settings.perLevel);
      const pointsHTML =
        grade.story && grade.points.length
          ? `<ul class="points" aria-label="Story points">${grade.points
              .map((point) => `<li class="${point.hit ? 'hit' : 'miss'}${point.required ? ' must' : ''}" lang="zh-Hans"><span aria-hidden="true">${point.hit ? '✓' : '✗'}</span> ${esc(point.label)}<span class="sr"> ${point.required ? 'must-say word, ' : ''}${point.hit ? 'said' : 'missed'}</span></li>`)
              .join('')}</ul>`
          : '';
      const heardHTML = heard ? `<p class="fine heard-line">What I heard: <span lang="zh-Hans">${esc(heard)}</span></p>` : '';
      if (grade.passed) {
        const nextLine =
          hiddenNext >= total
            ? 'Next round is all from memory — every character is hidden.'
            : `Next round, ${hiddenNext} of ${total} characters are hidden.`;
        const headline = justPassedOff
          ? `You did it! ${settings.goal} in a row!`
          : overridden
            ? 'Counted as correct'
            : !grade.story || grade.score === 10
              ? grade.story ? 'Perfect — 10 out of 10!' : 'Perfect!'
              : `Great retelling — ${grade.score} out of 10!`;
        const detail = justPassedOff
          ? 'You are ready to pass this off to your teacher.'
          : `${plural(after.streak, 'time')} in a row. ${after.passedOff ? '' : `${Math.max(0, settings.goal - after.streak)} to go.`}`;
        return `
          <div class="result good">
            <h2>${headline}</h2>
            <p>${detail}</p>
            ${pointsHTML}
            ${grade.story ? heardHTML : ''}
            <p class="fine">${nextLine}</p>
            <button class="big go" data-do="nextRound"><span>${justPassedOff ? 'Keep practicing' : 'Next round'}</span></button>
          </div>`;
      }
      const fixes = grade.substitutions
        .slice(0, 8)
        .map((s) => `<li>You said <b lang="zh-Hans">${esc(s.heard)}</b> — it should be <b lang="zh-Hans">${esc(s.expected)}</b></li>`)
        .join('');
      const extras = grade.extras.length
        ? `<li>Extra words: <b lang="zh-Hans">${esc(grade.extras.join(''))}</b></li>`
        : '';
      const missed = grade.missing ? `<li>${plural(grade.missing, 'character')} left out (underlined in red above)</li>` : '';
      const backLine = {
        stepBack: after.level < lastResult.before.level ? 'Some characters come back to help you.' : '',
        retry: '',
        startOver: 'All the characters come back.',
      }[settings.onMiss];
      return `
        <div class="result miss">
          <h2>${grade.story ? `${grade.score} out of 10 — not yet` : grade.percent >= 90 ? 'So close!' : 'Not yet — keep going!'}</h2>
          <p>${
            manual
              ? 'Marked as not yet.'
              : grade.story && grade.missedMustSay.length
                ? `You left out ${grade.missedMustSay.length === 1 ? 'a must-say word' : 'must-say words'}: <b lang="zh-Hans">${esc(grade.missedMustSay.join('、'))}</b>. Missing any underlined word keeps the score at ${core.SCORE_WITHOUT_MUST_SAY} or lower.`
              : grade.story
                ? `You need ${settings.passMark} or higher for a try to count. Add the story points marked ✗.`
                : `${plural(grade.slips, 'thing')} to fix. You got ${grade.percent}% right.`
          } ${backLine}</p>
          ${manual ? '' : grade.story ? pointsHTML : `<ul class="fixes">${missed}${fixes}${extras}</ul>`}
          ${heardHTML}
          <button class="big go" data-do="nextRound"><span>Try again</span></button>
          ${
            manual
              ? ''
              : confirmOverride
                ? '<p class="fine">Count this try as perfect? <button class="link" data-do="override">Yes, count it</button> · <button class="link" data-do="cancelOverride">No</button></p>'
                : '<p class="fine">Grown-ups: if the microphone misheard, <button class="link" data-do="askOverride">count it as correct</button>.</p>'
          }
        </div>`;
    };

    // The highest level worth sliding to: the one where every character is hidden.
    const topLevel = Math.ceil(spoken.size / settings.perLevel);

    const roundInfoText = (hiddenCount) => {
      const hiddenLine =
        hiddenCount === 0
          ? 'All the characters are showing.'
          : hiddenCount >= spoken.size
            ? 'From memory — every character is hidden.'
            : `${hiddenCount} of ${spoken.size} characters are hidden.`;
      const mustSayLine = settings.checkMode === 'story' && mustSay.size > 0 ? ' Underlined words must be said.' : '';
      return hiddenLine + mustSayLine;
    };

    const streakHTML = (progress) => {
      const streak = Math.min(progress.streak, settings.goal);
      return `
        <div class="dots">${dotsHTML(streak, settings.goal)}</div>
        <div class="streak-label">${progress.passedOff ? '<span class="badge">Passed off</span> ' : ''}${streak} of ${settings.goal} in a row</div>`;
    };

    const hideLabel = (level) => {
      const count = Math.min(spoken.size, level * settings.perLevel);
      return count === 0 ? 'None' : count >= spoken.size ? 'All' : String(count);
    };

    // Lets him jump ahead (or back) instead of waiting for characters to
    // disappear ten at a time. Only usable between tries.
    const hideSliderHTML = (progress) => {
      const level = Math.min(progress.level, topLevel);
      const usable = phase === 'ready' || phase === 'playing';
      return `
        <label class="slider-row">
          <span class="slider-name">Characters hidden</span>
          <span class="slider-end">None</span>
          <input type="range" data-hide min="0" max="${topLevel}" step="1" value="${level}" ${usable ? '' : 'disabled'} aria-label="Characters hidden">
          <span class="slider-end">All</span>
          <output class="slider-value">${hideLabel(level)}</output>
        </label>
        <p class="fine slider-note">Slide to All to try it from memory right away. Bringing characters back restarts the streak.</p>`;
    };

    const collectSpans = () => {
      spans = [];
      app.querySelectorAll('#passage [data-i]').forEach((span) => {
        spans[Number(span.dataset.i)] = span;
      });
      nowIndex = -1;
    };

    // Redraw only the passage, the streak and the hidden count, leaving the
    // sliders alone so one can be dragged without being replaced mid-drag.
    const refreshPassage = () => {
      const progress = store.progressFor(passage);
      const hidden = core.hiddenSet(progress.order, progress.level, settings.perLevel);
      const keepHighlight = nowIndex;
      document.getElementById('passage').innerHTML = passageHTML(hidden, null);
      document.querySelector('.round-info').textContent = roundInfoText(hidden.size);
      document.querySelector('.streak').innerHTML = streakHTML(progress);
      collectSpans();
      highlight(keepHighlight);
    };

    const render = () => {
      const progress = store.progressFor(passage);
      const hidden = core.hiddenSet(progress.order, progress.level, settings.perLevel);
      const marks = phase === 'result' && lastResult ? lastResult.grade.marks : null;
      const roundInfo = roundInfoText(hidden.size);

      app.innerHTML = `
        <header class="bar">
          <a class="back" href="#">‹ All passages</a>
          <div class="bar-title" lang="zh-Hans">${esc(set.title)} · ${esc(passage.title)}</div>
        </header>
        <main class="practice">
          <div class="streak">${streakHTML(progress)}</div>
          <div class="passage${settings.showPinyin ? ' with-pinyin' : ''}" id="passage" lang="zh-Hans">${passageHTML(phase === 'result' ? new Set() : hidden, marks)}</div>
          <p class="round-info">${
            phase !== 'result'
              ? roundInfo
              : marks && settings.checkMode === 'story'
                ? `Green words are story points you said; red ones were missed.${mustSay.size > 0 ? ' Underlined words must be said.' : ''} Tap a sentence to hear it again.`
                : 'Tap a sentence to hear it again.'
          }</p>
          ${notice ? `<p class="notice">${esc(notice)}</p>` : ''}
          ${
            phase === 'result'
              ? resultHTML()
              : `<p class="status" id="status" aria-live="polite">${statusText()}</p>
                 <p class="heard" id="heard" lang="zh-Hans"></p>
                 <div class="controls">${controlsHTML()}</div>`
          }
          <div class="toggles">
            <label><input type="checkbox" data-toggle="showPinyin" ${settings.showPinyin ? 'checked' : ''}> Show pinyin</label>
            ${ear.supported ? `<button class="link" data-do="${typing ? 'useMic' : 'useTyping'}">${typing ? 'Use the microphone' : 'Type instead of speaking'}</button>` : ''}
            <button class="link" data-do="restart">Start this passage over</button>
          </div>
          ${hideSliderHTML(progress)}
          ${speedSliderHTML(settings.voiceSpeed)}
        </main>`;

      collectSpans();
    };

    const onHideInput = (event) => {
      if (!event.target.matches('[data-hide]')) return;
      const level = Number(event.target.value);
      const progress = store.progressFor(passage);
      const madeEasier = level < Math.min(progress.level, topLevel);
      store.setProgress(passage, { ...progress, level, streak: madeEasier ? 0 : progress.streak });
      event.target.closest('.slider-row').querySelector('.slider-value').textContent = hideLabel(level);
      refreshPassage();
    };

    const setStatus = (text) => {
      const status = document.getElementById('status');
      if (status) status.textContent = text;
    };

    const listen = () => {
      phase = 'playing';
      notice = '';
      render();
      voice.play({
        text: passage.text,
        settings,
        onChar: highlight,
        onStatus: setStatus,
        onEnd: () => {
          heardThisRound = true;
          phase = 'ready';
          render();
        },
      });
    };

    const playSentenceAt = (index) => {
      const sentence = sentences.find((s) => index >= s.start && index < s.end);
      if (!sentence) return;
      voice.play({
        text: passage.text,
        settings,
        from: sentence.start,
        to: sentence.end,
        onChar: highlight,
        onStatus: () => {},
        onEnd: () => {},
      });
    };

    const judge = (heard, manualPass) => {
      const manual = typeof manualPass === 'boolean';
      const gradeStory = () => {
        const retold = core.scoreRetelling(passage, heard);
        return {
          story: true,
          passed: retold.score >= settings.passMark,
          score: retold.score,
          missedMustSay: retold.missedMustSay,
          points: retold.points,
          marks: retold.marks,
          slips: 0,
          substitutions: [],
          extras: [],
          missing: 0,
          percent: retold.score * 10,
        };
      };
      const grade = manual
        ? { passed: manualPass, marks: null, slips: manualPass ? 0 : 1, substitutions: [], extras: [], missing: 0, percent: manualPass ? 100 : 0 }
        : settings.checkMode === 'story'
          ? gradeStory()
          : core.grade(passage.text, heard, settings.allowedSlips);
      const before = store.progressFor(passage);
      const after = core.nextProgress(before, grade.passed, settings);
      store.setProgress(passage, after);
      lastResult = { grade, heard, before, after, manual, justPassedOff: after.passedOff && !before.passedOff };
      confirmOverride = false;
      notice = '';
      phase = 'result';
      render();
      if (lastResult.justPassedOff) celebrate();
    };

    const finishSpeak = async () => {
      if (phase !== 'listening' || !listener) return;
      phase = 'checking';
      const active = listener;
      listener = null;
      setStatus('Checking…');
      const heard = (await active.stop()).trim();
      if (phase !== 'checking') return;
      if (!heard) {
        phase = 'ready';
        notice = 'I didn’t hear anything. Check the microphone and try again — this try didn’t count.';
        render();
        return;
      }
      judge(heard);
    };

    const speak = () => {
      voice.stop();
      phase = 'listening';
      notice = '';
      render();
      const heardBox = document.getElementById('heard');
      listener = ear.listen({
        lang: settings.dialect,
        onUpdate: (settled, changing) => {
          if (phase !== 'listening') return;
          heardBox.innerHTML = `${esc(settled)}<span class="changing">${esc(changing)}</span>`;
          if (core.grade(passage.text, settled + changing, 0).slips === 0) finishSpeak();
        },
        onError: (message) => {
          listener = null;
          typing = true;
          phase = 'ready';
          notice = message;
          render();
        },
      });
    };

    const actions = {
      listen,
      speak,
      finishSpeak,
      stopListen: () => {
        voice.stop();
        phase = 'ready';
        render();
      },
      cancelSpeak: () => {
        if (listener) listener.cancel();
        listener = null;
        phase = 'ready';
        render();
      },
      checkTyped: () => {
        const typed = document.getElementById('typed').value.trim();
        if (typed) judge(typed);
      },
      markRight: () => judge('', true),
      markWrong: () => judge('', false),
      useMic: () => {
        typing = false;
        notice = '';
        render();
      },
      useTyping: () => {
        if (listener) listener.cancel();
        listener = null;
        typing = true;
        if (phase === 'listening') phase = 'ready';
        render();
      },
      nextRound: () => {
        lastResult = null;
        heardThisRound = false;
        phase = 'ready';
        render();
        if (settings.mustListen) listen();
      },
      askOverride: () => {
        confirmOverride = true;
        render();
      },
      cancelOverride: () => {
        confirmOverride = false;
        render();
      },
      override: () => {
        const after = core.nextProgress(lastResult.before, true, settings);
        store.setProgress(passage, after);
        lastResult = {
          ...lastResult,
          after,
          overridden: true,
          grade: { ...lastResult.grade, passed: true, marks: lastResult.grade.story ? lastResult.grade.marks : null },
          justPassedOff: after.passedOff && !lastResult.before.passedOff,
        };
        render();
        if (lastResult.justPassedOff) celebrate();
      },
      restart: () => {
        voice.stop();
        if (listener) listener.cancel();
        listener = null;
        store.resetProgress(passage);
        lastResult = null;
        heardThisRound = false;
        phase = 'ready';
        render();
      },
    };

    const onClick = (event) => {
      const button = event.target.closest('[data-do]');
      if (button && !button.disabled && actions[button.dataset.do]) {
        actions[button.dataset.do]();
        return;
      }
      const char = event.target.closest('#passage [data-i]');
      if (char && (phase === 'ready' || phase === 'result')) playSentenceAt(Number(char.dataset.i));
    };

    const onChange = (event) => {
      const toggle = event.target.dataset.toggle;
      if (!toggle) return;
      store.updateSettings({ [toggle]: event.target.checked });
      if (phase === 'playing') {
        voice.stop();
        phase = 'ready';
      }
      if (phase !== 'listening' && phase !== 'checking') render();
    };

    app.addEventListener('click', onClick);
    app.addEventListener('change', onChange);
    const unwireSpeed = wireSpeedSlider(app);
    app.addEventListener('input', onHideInput);
    leaveScreen = () => {
      app.removeEventListener('input', onHideInput);
      app.removeEventListener('click', onClick);
      app.removeEventListener('change', onChange);
      unwireSpeed();
      if (listener) listener.cancel();
      voice.stop();
    };

    render();
  };

  const celebrate = () => {
    const layer = document.createElement('div');
    layer.className = 'confetti';
    const colors = ['#c8402f', '#e9a820', '#2f8f63', '#2f6fb3', '#f3d9a4'];
    layer.innerHTML = Array.from({ length: 60 }, (_, i) => {
      const left = Math.random() * 100;
      const delay = Math.random() * 0.8;
      const spin = Math.random() * 360;
      return `<i style="left:${left}%;background:${colors[i % colors.length]};animation-delay:${delay}s;transform:rotate(${spin}deg)"></i>`;
    }).join('');
    document.body.appendChild(layer);
    setTimeout(() => layer.remove(), 4500);
  };

  // --------------------------------------------------------------- editor

  const showEditor = (set) => {
    const isNew = !set;
    const entries = isNew ? [{ id: '', title: '', text: '' }] : set.passages;
    const entryHTML = (entry, index) => `
      <div class="entry" data-id="${esc(entry.id || '')}">
        <div class="entry-head">
          <input class="entry-title" value="${esc(entry.title)}" placeholder="Part ${index + 1}" aria-label="Passage name">
          <button class="link danger" data-remove>Remove</button>
        </div>
        <textarea class="entry-text" lang="zh-Hans" rows="5" aria-label="Passage text"
          placeholder="Paste or type the Chinese here. Leave a blank line between paragraphs to make each one its own passage.">${esc(entry.text)}</textarea>
        <details class="entry-points">
          <summary>Story points to listen for (optional)</summary>
          <p class="fine">One per line: a name, place or fact he should mention. Put / between words that mean the same
            (<span lang="zh-Hans">女孩/女生</span>) and + when two things must both be said (<span lang="zh-Hans">妈妈+裁缝</span>).
            Put ! in front of a vocabulary word he must use (<span lang="zh-Hans">!裁缝</span>): leaving out any of those keeps the score at ${core.SCORE_WITHOUT_MUST_SAY} or lower.
            Leave this empty and the important words are picked out automatically.</p>
          <textarea class="entry-points-text" lang="zh-Hans" rows="5" aria-label="Story points">${esc((entry.points || []).join('\n'))}</textarea>
        </details>
      </div>`;

    app.innerHTML = `
      <header class="bar">
        <a class="back" href="#">‹ Cancel</a>
        <div class="bar-title">${isNew ? 'New passages' : 'Edit passages'}</div>
      </header>
      <main class="form">
        <label class="field">Name of this set
          <input id="setTitle" value="${esc(isNew ? '' : set.title)}" placeholder="e.g. Lesson 7 story">
        </label>
        <div id="entries">${entries.map(entryHTML).join('')}</div>
        <button class="btn quiet" id="addEntry">+ Another passage</button>
        <p class="fine">Changing a passage’s wording starts its progress over. Passages you add are read by
          ${store.state.settings.elevenKey ? 'your ElevenLabs voice.' : 'the browser’s built-in Chinese voice unless you add an ElevenLabs key in Settings.'}</p>
        <p class="error" id="formError" hidden></p>
        <div class="form-actions">
          <button class="btn go" id="saveSet">Save</button>
          ${isNew ? '' : '<button class="link danger" id="deleteSet">Delete this whole set</button>'}
          ${!isNew && set.starter && set.edited ? '<button class="link" id="restoreSet">Put back the original</button>' : ''}
        </div>
      </main>`;

    const list = document.getElementById('entries');
    document.getElementById('addEntry').addEventListener('click', () => {
      list.insertAdjacentHTML('beforeend', entryHTML({ id: '', title: '', text: '' }, list.children.length));
      list.lastElementChild.querySelector('textarea').focus();
    });
    list.addEventListener('click', (event) => {
      if (event.target.matches('[data-remove]')) event.target.closest('.entry').remove();
    });
    document.getElementById('saveSet').addEventListener('click', () => {
      const passages = Array.from(list.children).map((entry) => ({
        id: entry.dataset.id,
        title: entry.querySelector('.entry-title').value,
        text: entry.querySelector('.entry-text').value,
        points: entry.querySelector('.entry-points-text').value,
      }));
      if (!passages.some((p) => core.toSpokenUnits(p.text).length > 0)) {
        const error = document.getElementById('formError');
        error.hidden = false;
        error.textContent = 'Add the Chinese text for at least one passage.';
        return;
      }
      store.saveSet({ id: isNew ? null : set.id, title: document.getElementById('setTitle').value, passages });
      location.hash = '';
    });
    const deleteButton = document.getElementById('deleteSet');
    if (deleteButton) {
      deleteButton.addEventListener('click', () => {
        if (deleteButton.dataset.sure) {
          store.deleteSet(set.id);
          location.hash = '';
          return;
        }
        deleteButton.dataset.sure = '1';
        deleteButton.textContent = 'Really delete? Click again to confirm';
      });
    }
    const restoreButton = document.getElementById('restoreSet');
    if (restoreButton) {
      restoreButton.addEventListener('click', () => {
        store.restoreStarter(set.id);
        location.hash = '';
      });
    }
  };

  // --------------------------------------------------- adding a shared set

  const showImport = (code) => {
    const shared = store.readShareCode(code);
    if (!shared) {
      app.innerHTML = `
        <header class="bar"><a class="back" href="#">‹ All passages</a><div class="bar-title">Shared passages</div></header>
        <main class="form"><p class="error">This link is incomplete or damaged. Ask for it to be copied again.</p></main>`;
      return;
    }
    app.innerHTML = `
      <header class="bar"><a class="back" href="#">‹ Cancel</a><div class="bar-title">Add shared passages</div></header>
      <main class="form">
        <h2 lang="zh-Hans">${esc(shared.title)}</h2>
        ${shared.passages
          .map((p) => `<div class="entry"><strong>${esc(p.title)}</strong><p class="preview" lang="zh-Hans">${esc(p.text)}</p></div>`)
          .join('')}
        <div class="form-actions"><button class="btn go" id="addShared">Add to my passages</button></div>
      </main>`;
    document.getElementById('addShared').addEventListener('click', () => {
      store.saveSet({ id: null, title: shared.title, passages: shared.passages.map((p) => ({ id: '', ...p })) });
      location.hash = '';
    });
  };

  // ------------------------------------------------------------- settings

  const showSettings = () => {
    const { settings } = store.state;
    const options = (name, choices) =>
      `<select data-setting="${name}">${choices
        .map(([value, label]) => `<option value="${value}" ${String(settings[name]) === String(value) ? 'selected' : ''}>${label}</option>`)
        .join('')}</select>`;

    app.innerHTML = `
      <header class="bar"><a class="back" href="#">‹ All passages</a><div class="bar-title">Settings</div></header>
      <main class="form">
        <h2>The game</h2>
        <label class="field">Characters that disappear after each perfect try
          ${options('perLevel', [[5, '5'], [10, '10'], [15, '15'], [20, '20']])}</label>
        <label class="field">Perfect tries in a row to pass off
          ${options('goal', [[3, '3'], [5, '5'], [10, '10']])}</label>
        <label class="field">After a mistake
          ${options('onMiss', [
            ['stepBack', 'Bring some characters back (streak restarts)'],
            ['retry', 'Keep the same characters hidden (streak restarts)'],
            ['startOver', 'Show the whole passage again (streak restarts)'],
          ])}</label>
        <label class="field">How a try is checked
          ${options('checkMode', [
            ['story', 'Story points — his own words are fine, scored 1 to 10'],
            ['exact', 'Word for word — every character must match'],
          ])}
          <span class="fine">Story points: what he says is written down in Chinese and checked for the names, places and facts of the passage, in any order and any wording. Underlined vocabulary words must be said: leaving one out keeps the score at ${core.SCORE_WITHOUT_MUST_SAY} or lower.</span></label>
        <label class="field">Story points: score needed for a try to count
          ${options('passMark', [[6, '6 out of 10'], [7, '7 out of 10'], [8, '8 out of 10'], [9, '9 out of 10'], [10, '10 out of 10']])}</label>
        <label class="field">Word for word: how strict is “perfect”?
          ${options('allowedSlips', [
            [0, 'Every character right'],
            [1, 'Allow 1 slip'],
            [2, 'Allow 2 slips'],
            [3, 'Allow 3 slips'],
          ])}
          <span class="fine">The microphone sometimes mishears. Tones are not checked, and characters that sound the same count as right.</span></label>
        <label class="check"><input type="checkbox" data-setting="mustListen" ${settings.mustListen ? 'checked' : ''}> Listen to the passage before every try</label>

        <h2>Listening and speaking</h2>
        <label class="field">Language being spoken
          ${options('dialect', [
            ['zh-CN', 'Mandarin (Mainland China)'],
            ['zh-TW', 'Mandarin (Taiwan)'],
            ['yue-Hant-HK', 'Cantonese'],
          ])}</label>
        ${speedSliderHTML(settings.voiceSpeed)}
        <label class="check"><input type="checkbox" data-setting="showPinyin" ${settings.showPinyin ? 'checked' : ''}> Show pinyin above the characters</label>

        <h2>Voice for passages you add</h2>
        <p class="fine">The passages that come with the app already have recordings. For passages you add yourself,
          paste an ElevenLabs API key here and they will be recorded the first time they are played. Without a key the
          browser’s built-in Chinese voice reads them. The key is saved only in this browser.</p>
        <label class="field">ElevenLabs API key
          <input type="password" data-setting="elevenKey" value="${esc(settings.elevenKey)}" autocomplete="off" placeholder="Optional"></label>
        <label class="field">ElevenLabs voice ID
          <input data-setting="elevenVoice" value="${esc(settings.elevenVoice)}" placeholder="Leave empty for the default voice"></label>

        <h2>Start fresh</h2>
        <button class="link danger" id="eraseProgress">Erase all progress on this device</button>
      </main>`;

    leaveScreen = wireSpeedSlider(app);
    app.querySelectorAll('[data-setting]').forEach((control) => {
      control.addEventListener('change', () => {
        const name = control.dataset.setting;
        const isNumber = typeof store.DEFAULT_SETTINGS[name] === 'number';
        const value = control.type === 'checkbox' ? control.checked : isNumber ? Number(control.value) : control.value.trim();
        store.updateSettings({ [name]: value });
      });
    });
    const erase = document.getElementById('eraseProgress');
    erase.addEventListener('click', () => {
      if (!erase.dataset.sure) {
        erase.dataset.sure = '1';
        erase.textContent = 'Really erase? Click again to confirm';
        return;
      }
      store.state.progress = {};
      store.save();
      erase.textContent = 'Progress erased';
      erase.disabled = true;
    });
  };

  // ---------------------------------------------------------------- routes

  const route = () => {
    if (leaveScreen) leaveScreen();
    leaveScreen = null;
    voice.stop();
    window.scrollTo(0, 0);
    const hash = location.hash.slice(1);

    if (hash.startsWith('add:')) return showImport(hash.slice(4));
    if (hash === 'settings') return showSettings();
    if (hash === 'edit-new') return showEditor(null);
    if (hash.startsWith('edit-')) {
      const set = store.state.sets.find((item) => item.id === hash.slice(5));
      return set ? showEditor(set) : showHome();
    }
    if (hash.startsWith('p-')) {
      const found = store.findPassage(hash.slice(2));
      return found ? showPractice(found.set, found.passage) : showHome();
    }
    return showHome();
  };

  window.addEventListener('hashchange', route);
  route();
})();
