(() => {
  'use strict';

  const DATA = window.QUIZ_DATA;
  const STORAGE_KEY = 'strategy-practice-local-v3';
  const qById = new Map(DATA.questions.map(q => [q.id, q]));
  const topicById = new Map(DATA.topics.map(t => [t.id, t]));
  const syllabusTopics = DATA.topics.filter(topic => !topic.mixed);
  const courseReviewTopic = DATA.topics.find(topic => topic.mixed);

  const els = {
    layout: document.querySelector('.layout'),
    main: document.getElementById('mainContent'),
    tutorPanel: document.getElementById('tutorPanel'),
    tutorPullTab: document.getElementById('tutorPullTab'),
    tutorNudge: document.getElementById('tutorNudge'),
    collapseTutor: document.getElementById('collapseTutor'),
    tutorMobileToggle: document.getElementById('tutorMobileToggle'),
    chatMessages: document.getElementById('chatMessages'),
    tutorForm: document.getElementById('tutorForm'),
    tutorInput: document.getElementById('tutorInput')
  };

  let store = loadStore();
  let view = 'dashboard';
  let historyFilter = 'all';
  let tutorMessages = [];
  let pendingReasoningAttemptId = null;
  let tutorBusy = false;
  let selectedChoice = null;
  const DEFAULT_TUTOR_PROMPT = 'I know the answer. Want me to help you figure it out?';
  const DEFAULT_TUTOR_PLACEHOLDER = 'Ask about this question…';
  const REASONING_TUTOR_PLACEHOLDER = 'Explain your reasoning...';

  function defaultStore(){
    return {attempts: [], activeRound: null, lastRoundSummary: null};
  }

  function loadStore(){
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultStore();
      const parsed = JSON.parse(raw);
      return {attempts: Array.isArray(parsed.attempts) ? parsed.attempts : [], activeRound: parsed.activeRound || null, lastRoundSummary: parsed.lastRoundSummary || null};
    } catch (e) {
      return defaultStore();
    }
  }

  function saveStore(){
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(store)); } catch (e) {}
  }

  function escapeHtml(value=''){
    return String(value).replace(/[&<>'"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]));
  }

  function shuffle(arr){
    const a = arr.slice();
    for (let i=a.length-1;i>0;i--){
      const j = Math.floor(Math.random()*(i+1));
      [a[i],a[j]]=[a[j],a[i]];
    }
    return a;
  }

  function fmtPct(n,d){ return d ? Math.round((n/d)*100)+'%' : '—'; }
  function percent(n,d){ return d ? n/d*100 : 0; }
  function fmtDate(ts){
    const then = new Date(ts);
    const now = new Date();
    const thenDay = new Date(then.getFullYear(), then.getMonth(), then.getDate());
    const nowDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const days = Math.max(0, Math.floor((nowDay - thenDay) / 86400000));
    if (days === 0) return 'Today';
    if (days < 7) return `${days} day${days === 1 ? '' : 's'} ago`;
    const weeks = Math.floor(days / 7);
    return `${weeks} week${weeks === 1 ? '' : 's'} ago`;
  }


  function missedQuestionIdsForTopic(topicId){
    const topic=topicById.get(topicId);
    if(!topic) return [];
    const latest=latestAttemptByQuestion();
    return topic.questionIds.filter(id => latest.has(id) && !latest.get(id).correct);
  }

  function latestAttemptByQuestion(){
    const map = new Map();
    for (const a of store.attempts) {
      const prev = map.get(a.qid);
      if (!prev || a.timestamp > prev.timestamp) map.set(a.qid, a);
    }
    return map;
  }

  function missedQuestionIds(){
    return [...latestAttemptByQuestion().values()].filter(a => !a.correct).map(a => a.qid);
  }

  function topicProgress(topic,latest){
    let correct = 0;
    let incorrect = 0;
    for (const id of topic.questionIds) {
      const attempt = latest.get(id);
      if (!attempt) continue;
      if (attempt.correct) correct++;
      else incorrect++;
    }
    return {topic, correct, incorrect, answered:correct+incorrect, total:topic.questionIds.length};
  }

  function dashboardRecommendation(rows){
    const review=rows.filter(r=>r.incorrect>0).sort((a,b)=>
      b.incorrect-a.incorrect ||
      (a.correct/Math.max(1,a.answered))-(b.correct/Math.max(1,b.answered)) ||
      b.answered-a.answered
    )[0];
    if(review){
      return {
        topic:review.topic,
        mode:'incorrect',
        reason:`${review.incorrect} question${review.incorrect===1?'':'s'} to revisit`
      };
    }
    const unseen=rows.find(r=>r.answered===0);
    if(unseen){
      return {topic:unseen.topic,mode:'starter',reason:'New syllabus topic'};
    }
    const partial=rows.filter(r=>r.answered<r.total).sort((a,b)=>(a.answered/a.total)-(b.answered/b.total))[0];
    if(partial){
      return {
        topic:partial.topic,
        mode:'starter',
        reason:`${partial.answered} of ${partial.total} questions seen`
      };
    }
    return {topic:courseReviewTopic || DATA.topics[0],mode:'starter',reason:'Mixed course review'};
  }

  function startRecommendation(rec){
    if(!rec || !rec.topic) return;
    if(rec.mode==='incorrect'){
      const ids=missedQuestionIdsForTopic(rec.topic.id);
      if(ids.length) return startRoundFromIds(rec.topic.id,shuffle(ids));
    }
    const count=Math.min(5,rec.topic.questionIds.length);
    startRound(rec.topic.id,count);
  }

  function conceptPracticeIds(qid){
    const q=qById.get(Number(qid));
    if(!q) return [];
    const sameLecture=DATA.questions.filter(other=>other.id!==q.id && other.contentTopicId===q.contentTopicId && other.lecture===q.lecture).map(other=>other.id);
    const sameTopic=DATA.questions.filter(other=>other.id!==q.id && other.contentTopicId===q.contentTopicId && other.lecture!==q.lecture).map(other=>other.id);
    const pool=[q.id,...shuffle(sameLecture),...shuffle(sameTopic)];
    return [...new Set(pool)].slice(0,5);
  }

  function startConceptPractice(qid){
    const q=qById.get(Number(qid));
    if(!q) return;
    const ids=shuffle(conceptPracticeIds(q.id));
    if(ids.length) startRoundFromIds(q.contentTopicId,ids);
  }

  function icon(name,extraClass=''){
    return `<svg class="icon ${extraClass}" aria-hidden="true"><use href="#${name}"/></svg>`;
  }

  function dashboardTopic({topic, correct, incorrect, total}){
    const name = topic.mixed ? 'Course review' : topic.short;
    const summary = topic.mixed
      ? `<span class="course-icon">${icon('layers')}</span>
         <strong class="course-copy">${name}</strong>`
      : `<span class="topic-number">${escapeHtml(topic.number)}</span>
         <span class="topic-copy">
           <strong class="topic-title">${escapeHtml(name)}</strong>
           <small class="topic-progress">
             <span class="topic-track" aria-hidden="true"><span style="width:${percent(correct,total)}%"></span></span>
             <span>${correct} / ${total}<span class="sr-only"> correct</span></span>
           </small>
         </span>`;
    return `
      <details class="topic${topic.mixed ? ' course-review' : ''}" name="syllabus-topic" data-topic="${escapeHtml(topic.id)}">
        <summary${topic.mixed ? '' : ` title="${escapeHtml(topic.title)}"`}>${summary}${icon('chevron','disclosure')}</summary>
        <div class="topic-options" role="group" aria-label="Practice options for ${escapeHtml(name)}">
          ${total>5 ? '<button type="button" data-practice-mode="five">5 questions</button>' : ''}
          <button type="button" data-practice-mode="all">All ${total}</button>
          <button type="button" data-practice-mode="incorrect" ${incorrect ? '' : 'disabled'}>Incorrect${incorrect ? ` (${incorrect})` : ''}</button>
        </div>
      </details>`;
  }

  function dashboardShortcut({id,variant,symbol,label,title,detail}){
    return `
      <button class="shortcut ${variant}" id="${id}" type="button">
        <span class="shortcut-icon">${icon(symbol)}</span>
        <span class="shortcut-copy">
          ${label ? `<span class="shortcut-label">${label}</span>` : ''}
          <strong>${escapeHtml(title)}</strong>
          <small>${escapeHtml(detail)}</small>
        </span>
        <span class="shortcut-arrow">${icon('arrow')}</span>
      </button>`;
  }

  function renderDashboard(){
    view = 'dashboard';
    const latest = latestAttemptByQuestion();
    const topicRows = syllabusTopics.map(topic => topicProgress(topic,latest));
    const recommendation = dashboardRecommendation(topicRows);
    const paused = store.activeRound?.paused ? store.activeRound : null;
    const attempts = store.attempts.length;
    const correct = store.attempts.filter(attempt => attempt.correct).length;
    const seen = DATA.questions.filter(question => latest.has(question.id)).length;
    const total = DATA.questions.length;

    els.main.innerHTML = `
      <div class="page dashboard-page">
        <header class="masthead">
          <span class="brand-mark">${icon('book')}</span>
          <h1>Strategy Practice</h1>
        </header>

        <div class="dashboard-grid">
          <section class="syllabus panel" aria-labelledby="syllabus-title">
            <h2 class="syllabus-heading" id="syllabus-title">Syllabus topics</h2>
            <div class="topics">${topicRows.map(dashboardTopic).join('')}</div>
            ${courseReviewTopic ? dashboardTopic(topicProgress(courseReviewTopic,latest)) : ''}
          </section>

          <section class="shortcuts" aria-label="Practice and history">
            ${paused ? dashboardShortcut({
              id:'continuePractice', variant:'resume', symbol:'play', label:'Continue practice',
              title:roundTopicMeta(paused,qById.get(paused.questionIds[paused.currentIndex])).short,
              detail:`Question ${paused.currentIndex+1} of ${paused.questionIds.length}`
            }) : ''}
            ${dashboardShortcut({
              id:'recommendedPractice', variant:'recommend', symbol:'target', label:'Recommended next',
              title:recommendation.topic.short, detail:recommendation.reason
            })}
            ${dashboardShortcut({
              id:'questionHistory', variant:'history', symbol:'history',
              title:'Question history', detail:'Review your past answers'
            })}
            <section class="overview panel" aria-labelledby="overview-title">
              <h2 id="overview-title">Practice overview</h2>
              <div class="overview-grid">
                <div class="attempts overview-metric metric-head">
                  <h3>Attempts</h3><strong class="metric-value">${attempts}</strong>
                </div>
                <div class="overview-metric outcomes">
                  <div class="metric-head"><h3>Accuracy</h3><strong class="metric-value">${fmtPct(correct,attempts)}</strong></div>
                  <div class="visual-track${attempts ? ' outcomes-track' : ''}" aria-hidden="true"><span style="width:${percent(correct,attempts)}%"></span></div>
                  <div class="outcome-legend"><span><i></i><b>${correct}</b> correct</span><span><i></i><b>${attempts-correct}</b> incorrect</span></div>
                </div>
                <div class="overview-metric coverage">
                  <div class="metric-head"><h3>Questions seen</h3><strong class="metric-value">${seen} <small>/ ${total}</small></strong></div>
                  <div class="visual-track coverage-track" aria-hidden="true"><span style="width:${percent(seen,total)}%"></span></div>
                </div>
              </div>
            </section>
          </section>
        </div>
      </div>`;
    els.main.querySelector('#continuePractice')?.addEventListener('click',resumeRound);
    els.main.querySelector('#recommendedPractice').addEventListener('click',()=>startRecommendation(recommendation));
    els.main.querySelector('#questionHistory').addEventListener('click',()=>setView('history'));
    els.main.querySelectorAll('[data-practice-mode]').forEach(button => button.addEventListener('click',()=>{
      const topic = topicById.get(button.closest('[data-topic]').dataset.topic);
      const mode = button.dataset.practiceMode;
      if (mode==='incorrect') {
        const ids = missedQuestionIdsForTopic(topic.id);
        if (ids.length) startRoundFromIds(topic.id,shuffle(ids));
      } else {
        startRound(topic.id,mode==='five' ? 5 : topic.questionIds.length);
      }
    }));
    els.main.scrollTop = 0;
    syncTutorAvailability();
  }

  function setView(next){
    if (next==='dashboard') return renderDashboard();
    view = next;
    if (next==='history') {
      renderHistory();
      els.main.scrollTop = 0;
    } else {
      renderQuestion();
    }
    syncTutorAvailability();
  }

  function startMissedReview(){
    const ids = missedQuestionIds();
    if (!ids.length) return;
    startRoundFromIds('review', ids);
  }

  function startRound(topicId, count){
    const topic = topicById.get(topicId);
    if (!topic) return;
    const n = Math.max(1, Math.min(Number(count)||10, topic.questionIds.length));
    startRoundFromIds(topicId, shuffle(topic.questionIds).slice(0,n));
  }

  function startRoundFromIds(practiceTopicId, ids){
    store.activeRound = {
      id: Date.now()+'-'+Math.random().toString(36).slice(2,8),
      practiceTopicId,
      questionIds: ids.slice(),
      currentIndex: 0,
      responses: {},
      startedAt: Date.now(),
      paused: false,
      pendingSelection: null,
      tutorMessages: []
    };
    tutorMessages = [{role:'assistant', text:DEFAULT_TUTOR_PROMPT}];
    pendingReasoningAttemptId = null;
    selectedChoice = null;
    clearTutorFlash();
    hideTutorNudge();
    setTutorPlaceholder(false);
    setTutorCollapsed(true);
    saveStore();
    setView('practice');
  }

  function pauseRound(){
    const round=currentRound();
    if(!round) return renderDashboard();
    round.paused=true;
    round.pendingSelection=selectedChoice || null;
    round.tutorMessages=tutorMessages.slice();
    saveStore();
    hideTutorNudge();
    clearTutorFlash();
    setTutorPlaceholder(false);
    pendingReasoningAttemptId=null;
    setView('dashboard');
  }

  function resumeRound(){
    const round=currentRound();
    if(!round) return renderDashboard();
    round.paused=false;
    selectedChoice=round.pendingSelection || null;
    tutorMessages=Array.isArray(round.tutorMessages) ? round.tutorMessages.slice() : [];
    saveStore();
    setTutorCollapsed(true);
    setView('practice');
  }

  function currentRound(){ return store.activeRound; }
  function currentQuestion(){
    const r=currentRound();
    return r ? qById.get(r.questionIds[r.currentIndex]) : null;
  }

  function roundTopicMeta(round,q){
    if (!round) return {short:'Practice',lectures:''};
    if (round.practiceTopicId === 'review') return {short:'Review missed questions',lectures:q ? `Lecture ${q.lecture}` : ''};
    return topicById.get(round.practiceTopicId) || {short:'Practice',lectures:''};
  }

  function responseIsRevealed(response){
    if(!response) return false;
    if(response.correct) return true;
    // Older saved rounds did not have a revealed field because answers were shown immediately.
    return response.revealed !== false;
  }

  function ensureTutorForQuestion(response){
    if (!tutorMessages.length) {
      tutorMessages = [{role:'assistant', text:DEFAULT_TUTOR_PROMPT}];
    }
    let needsReasoning = false;
    if (response) {
      const attempt = store.attempts.find(a => a.id === response.attemptId);
      if (attempt && attempt.studentReasoning == null && !attempt.reasoningSkipped) {
        pendingReasoningAttemptId = attempt.id;
        needsReasoning = true;
      }
      const prompt = response.correct
        ? 'Correct. What reasoning led you to that answer?'
        : `What led you to choose ${response.selected}?`;
      if (!tutorMessages.some(m => m.role === 'assistant' && m.text === prompt)) {
        tutorMessages.push({role:'assistant', text:prompt});
      }
    }
    setTutorPlaceholder(needsReasoning);
    renderTutorMessages();
  }

  function renderQuestion({preserveScrollTop=null}={}){
    const round=currentRound();
    if (!round) return renderDashboard();
    const q=currentQuestion();
    if (!q) return finishRound();
    const response=round.responses[q.id] || null;
    ensureTutorForQuestion(response);
    const topic=roundTopicMeta(round,q);
    const total=round.questionIds.length;
    const waitingForWrongReasoning=!!response && !response.correct && !responseIsRevealed(response);
    const progressHtml=total>10
      ? `<div class="long-progress" aria-label="Question ${round.currentIndex+1} of ${total}"><div class="long-progress-track"><div class="long-progress-fill" style="width:${Math.round(((round.currentIndex+1)/total)*100)}%"></div></div></div>`
      : `<div class="progress">${round.questionIds.map((id,i)=>`<div class="step ${i<round.currentIndex?'done':''} ${i===round.currentIndex?'active':''}">${i+1}</div>`).join('')}</div>`;
    const actions=!response
      ? `<div class="question-actions"><button class="primary-button" id="checkAnswer" type="button" ${selectedChoice?'':'disabled'}>Check answer</button></div>`
      : waitingForWrongReasoning
        ? `<div class="question-actions"><button class="secondary-button" id="skipReasoning" type="button">Skip reasoning</button></div>`
        : `<div class="question-actions"><button class="primary-button" id="nextQuestion" type="button">${round.currentIndex===total-1?'Finish':'Next question'}</button></div>`;
    els.main.innerHTML = `
      <div class="page quiz-page">
        <div class="quiz-head">
          <div><div class="eyebrow">${escapeHtml(topic.lectures || `Lecture ${q.lecture}`)}</div><h1>${escapeHtml(topic.short)}</h1></div>
          <div class="quiz-head-actions"><div class="qcount">${total>10?`Question ${round.currentIndex+1} of ${total}`:`${round.currentIndex+1} / ${total}`}</div><button class="secondary-button pause-button" id="pausePractice" type="button">Pause practice</button></div>
        </div>
        ${progressHtml}
        <section class="question-card">
          <div class="question-text">${escapeHtml(q.stem)}</div>
          <div id="choices">${['A','B','C','D'].map(letter => choiceHtml(q,letter,response,selectedChoice)).join('')}</div>
          ${response ? feedbackHtml(q,response) : ''}
          ${actions}
        </section>
      </div>`;

    document.getElementById('pausePractice')?.addEventListener('click', pauseRound);
    if (!response) {
      els.main.querySelectorAll('.choice').forEach(btn => btn.addEventListener('click', () => selectChoice(btn.dataset.letter)));
      document.getElementById('checkAnswer')?.addEventListener('click', () => { if(selectedChoice) answerCurrent(selectedChoice); });
    } else if (waitingForWrongReasoning) {
      document.getElementById('skipReasoning')?.addEventListener('click', skipCurrentReasoning);
    } else {
      document.getElementById('nextQuestion')?.addEventListener('click', nextQuestion);
    }
    const preAnswerNudge = !response && consecutiveWrongBeforeCurrent() > 3;
    if (preAnswerNudge) showTutorNudge(DEFAULT_TUTOR_PROMPT);
    else if (!response) hideTutorNudge();
    requestAnimationFrame(() => {
      if (Number.isFinite(preserveScrollTop)) els.main.scrollTop = preserveScrollTop;
      else els.main.scrollTo({top:0,behavior:'smooth'});
      requestAnimationFrame(() => {
        if (waitingForWrongReasoning) ensureControlVisible(document.getElementById('skipReasoning'));
        else if (response) ensureControlVisible(document.getElementById('nextQuestion'));
      });
    });
  }

  function ensureControlVisible(control,{reserveBelow=0}={}){
    if(!control) return;
    const mainRect=els.main.getBoundingClientRect();
    const controlRect=control.getBoundingClientRect();
    const margin=24;
    const targetBottom=mainRect.bottom - margin - reserveBelow;
    if(controlRect.bottom > targetBottom){
      els.main.scrollBy({top:controlRect.bottom - targetBottom,behavior:'smooth'});
    }else if(controlRect.top < mainRect.top + margin){
      els.main.scrollBy({top:controlRect.top - (mainRect.top + margin),behavior:'smooth'});
    }
  }

  function selectChoice(letter){
    if(!['A','B','C','D'].includes(letter)) return;
    selectedChoice=letter;
    const round=currentRound();
    if(round){round.pendingSelection=letter;saveStore();}
    els.main.querySelectorAll('.choice').forEach(btn=>{
      const selected=btn.dataset.letter===letter;
      btn.classList.toggle('selected',selected);
      btn.setAttribute('aria-pressed',selected?'true':'false');
    });
    const check=document.getElementById('checkAnswer');
    if(check){
      check.disabled=false;
      requestAnimationFrame(()=>ensureControlVisible(check,{reserveBelow:100}));
    }
  }

  function choiceHtml(q,letter,response,pendingSelection=null){
    let cls='choice', mark='';
    if (response) {
      const revealed=responseIsRevealed(response);
      if (revealed && letter===q.answer) { cls+=' correct'; mark='✓'; }
      if (letter===response.selected && !response.correct) { cls+=' wrong'; mark='×'; }
      else if (letter===response.selected) cls+=' selected';
    } else if(letter===pendingSelection) {
      cls+=' selected';
    }
    const pressed=!response && letter===pendingSelection ? 'true' : 'false';
    return `<button class="${cls}" type="button" data-letter="${letter}" aria-pressed="${pressed}" ${response?'disabled':''}>
      <span class="choice-letter">${letter}</span><span>${escapeHtml(q.options[letter])}</span><span class="mark">${mark}</span>
    </button>`;
  }

  function feedbackHtml(q,response){
    if (response.correct) return `<div class="feedback"><strong>Correct.</strong> ${escapeHtml(q.explanation)}</div>`;
    if (!responseIsRevealed(response)) return `<div class="feedback pending-reveal"><strong>Incorrect.</strong> Explain your reasoning in the Tutor, or skip reasoning to reveal the answer.</div>`;
    return `<div class="feedback"><strong>Correct answer: ${q.answer}.</strong> ${escapeHtml(q.explanation)}</div>`;
  }

  function statsTopicForAttempt(round,q){
    if (round.practiceTopicId === 'review') return q.contentTopicId;
    return round.practiceTopicId;
  }

  function consecutiveWrongBeforeCurrent(){
    const round=currentRound();
    if(!round) return 0;
    let streak=0;
    for(let i=round.currentIndex-1;i>=0;i--){
      const response=round.responses[round.questionIds[i]];
      if(!response) continue;
      if(response.correct) break;
      streak += 1;
    }
    return streak;
  }

  function answerCurrent(letter){
    const round=currentRound(), q=currentQuestion();
    if (!round || !q || round.responses[q.id] || !['A','B','C','D'].includes(letter)) return;
    const correct = letter===q.answer;
    const attempt={
      id: Date.now()+'-'+Math.random().toString(36).slice(2,9),
      timestamp: Date.now(),
      qid:q.id,
      lecture:q.lecture,
      contentTopicId:q.contentTopicId,
      practiceTopicId:round.practiceTopicId,
      statsTopicId:statsTopicForAttempt(round,q),
      selected:letter,
      correct,
      reasoning:null,
      studentReasoning:null
    };
    store.attempts.push(attempt);
    round.responses[q.id]={selected:letter,correct,attemptId:attempt.id,revealed:correct};
    round.pendingSelection=null;
    selectedChoice=null;
    saveStore();
    pendingReasoningAttemptId=attempt.id;
    setTutorPlaceholder(true);
    hideTutorNudge();
    if (!correct) flashTutorOnce();
    const previousScrollTop=els.main.scrollTop;
    renderQuestion({preserveScrollTop:previousScrollTop});
    showTutorNudge(correct ? 'Correct. What reasoning led you to that answer?' : `What led you to choose ${letter}?`);
  }

  function revealWrongResponseForAttempt(attemptId){
    const round=currentRound();
    if(!round || !attemptId) return false;
    const response=Object.values(round.responses).find(r=>r && r.attemptId===attemptId);
    if(!response || response.correct || responseIsRevealed(response)) return false;
    response.revealed=true;
    saveStore();
    const previousScrollTop=els.main.scrollTop;
    renderQuestion({preserveScrollTop:previousScrollTop});
    return true;
  }

  function skipCurrentReasoning(){
    const round=currentRound(), q=currentQuestion();
    if(!round || !q) return;
    const response=round.responses[q.id];
    if(!response || response.correct || responseIsRevealed(response)) return;
    const attempt=store.attempts.find(a=>a.id===response.attemptId);
    if(attempt && attempt.studentReasoning==null) attempt.reasoningSkipped=true;
    pendingReasoningAttemptId=null;
    response.revealed=true;
    setTutorPlaceholder(false);
    hideTutorNudge();
    saveStore();
    const previousScrollTop=els.main.scrollTop;
    renderQuestion({preserveScrollTop:previousScrollTop});
  }

  function nextQuestion(){
    const round=currentRound();
    if (!round) return;
    pendingReasoningAttemptId=null;
    selectedChoice=null;
    round.pendingSelection=null;
    clearTutorFlash();
    hideTutorNudge();
    setTutorPlaceholder(false);
    if (round.currentIndex >= round.questionIds.length-1) return finishRound();
    round.currentIndex += 1;
    tutorMessages = [];
    setTutorCollapsed(true);
    saveStore();
    renderQuestion();
  }

  function topicLabelForQuestion(q){
    return topicById.get(q.contentTopicId)?.short || q.concept || `Lecture ${q.lecture}`;
  }

  const LECTURE_AREA_LABELS = {
    1:'What is strategy?',
    2:'Strategy-making: deliberate & emergent',
    3:'PESTEL & macro-environment',
    4:'Risk, uncertainty, forecasting & scenarios',
    5:'Five Forces & industry dynamics',
    6:'Strategic groups & segmentation',
    7:'Ecosystems & profit pools',
    8:'Resources, capabilities & VRIO',
    9:'Learning & dynamic capabilities',
    10:'Data, AI & analytics',
    11:'Competitive strategy & TOWS',
    12:'Business models & platforms',
    13:'Game theory & behavioural strategy',
    14:'Purpose, CSR & stakeholders',
    15:'Circular & social business models',
    16:'Entrepreneurial strategy & effectuation',
    17:'Innovation & disruption',
    18:'Corporate scope & diversification',
    19:'Vertical integration & outsourcing',
    20:'Value-chain collaboration',
    21:'Strategy implementation & evaluation'
  };

  function lectureAreaLabel(q){
    return LECTURE_AREA_LABELS[q?.lecture] || topicLabelForQuestion(q);
  }

  function explicitReasoningSignal(text){
    const raw=String(text||'').trim();
    if(!raw) return null;
    const t=raw.toLowerCase();
    if(/\b(guess(?:ed|ing)?|random(?:ly)?|not sure|unsure|no idea)\b/.test(t)) return 'uncertainty';
    if(/\b(misread|read (?:it|the question) wrong|overlooked|didn['’]?t notice|missed the word|skimmed)\b/.test(t)) return 'reading';
    if(/\b(confused|mixed up|mixing up)\b/.test(t)) return 'concept-mixup';
    return null;
  }

  function usableTutorDiagnosis(attempt){
    const d=String(attempt?.reasoningDiagnosis||'').trim();
    if(!d || d.startsWith('Compare your reasoning with the course explanation:')) return null;
    return d;
  }

  function buildRoundDiagnostics(items){
    const areas=new Map();
    const difficulty=new Map();
    const signals={uncertainty:0,reading:0,'concept-mixup':0};
    const diagnosisByArea=new Map();

    items.forEach(item=>{
      const area=lectureAreaLabel(item.q);
      const row=areas.get(area)||{label:area,total:0,correct:0,wrong:0,concepts:[],reasonedWrong:0};
      row.total+=1;
      if(item.r.correct) row.correct+=1;
      else {
        row.wrong+=1;
        if(item.q.concept && !row.concepts.includes(item.q.concept)) row.concepts.push(item.q.concept);
        const reasoning=String(item.attempt?.studentReasoning||'').trim();
        if(reasoning){
          row.reasonedWrong+=1;
          const signal=explicitReasoningSignal(reasoning);
          if(signal) signals[signal]+=1;
        }
        const diagnosis=usableTutorDiagnosis(item.attempt);
        if(diagnosis && !diagnosisByArea.has(area)) diagnosisByArea.set(area,diagnosis);
      }
      areas.set(area,row);

      const level=String(item.q.difficulty||'').toLowerCase();
      if(level){
        const d=difficulty.get(level)||{total:0,correct:0};
        d.total+=1; if(item.r.correct)d.correct+=1; difficulty.set(level,d);
      }
    });

    const areaRows=[...areas.values()].map(row=>({
      ...row,
      accuracy:row.total?row.correct/row.total:0,
      // Laplace adjustment prevents 1/1 from automatically outranking a larger body of evidence.
      adjusted:(row.correct+1)/(row.total+2)
    }));

    const strongest=areaRows
      .filter(x=>x.total>=2 && x.correct>0 && x.accuracy>=0.80)
      .sort((a,b)=>b.adjusted-a.adjusted || b.total-a.total || b.accuracy-a.accuracy)
      .slice(0,2);

    const review=areaRows
      .filter(x=>x.wrong>0)
      .sort((a,b)=>b.wrong-a.wrong || (b.wrong/b.total)-(a.wrong/a.total) || b.total-a.total)
      .slice(0,3)
      .map(x=>({...x,diagnosis:diagnosisByArea.get(x.label)||null}));

    const diffRows=[...difficulty.entries()]
      .map(([label,v])=>({label,...v,accuracy:v.total?v.correct/v.total:0}))
      .filter(x=>x.total>=2)
      .sort((a,b)=>a.accuracy-b.accuracy);
    let difficultyPattern='';
    if(diffRows.length>=2){
      const low=diffRows[0], high=diffRows[diffRows.length-1];
      if(high.accuracy-low.accuracy>=0.25){
        difficultyPattern=`Performance dropped most on ${low.label} questions (${low.correct}/${low.total} correct).`;
      }
    }

    let reasoningPattern='';
    const signalTotal=signals.uncertainty+signals.reading+signals['concept-mixup'];
    if(signalTotal){
      const parts=[];
      if(signals.uncertainty) parts.push(`uncertainty/guessing was explicitly mentioned ${signals.uncertainty} time${signals.uncertainty===1?'':'s'}`);
      if(signals.reading) parts.push(`a reading/attention slip was explicitly mentioned ${signals.reading} time${signals.reading===1?'':'s'}`);
      if(signals['concept-mixup']) parts.push(`a conceptual mix-up was explicitly mentioned ${signals['concept-mixup']} time${signals['concept-mixup']===1?'':'s'}`);
      reasoningPattern=`From the student's own explanations, ${parts.join('; ')}.`;
    }

    return {strongest,review,difficultyPattern,reasoningPattern};
  }

  function renderDiagnosticFeedback(diag){
    const strengthHtml=diag.strongest.length
      ? `<ul>${diag.strongest.map(x=>`<li><strong>${escapeHtml(x.label)}</strong> — ${x.correct}/${x.total} correct.</li>`).join('')}</ul>`
      : '<div class="diagnostic-muted">No sub-area had enough repeated evidence to call a clear strength yet.</div>';

    const strongLabels=new Set(diag.strongest.map(x=>x.label));
    const reviewHtml=diag.review.length
      ? `<ol>${diag.review.map(x=>{
          const diagnosisText=x.diagnosis && x.diagnosis.length>180 ? x.diagnosis.slice(0,177)+'…' : x.diagnosis;
          const diagnosis=diagnosisText ? `<div class="diagnostic-note">Reasoning evidence: ${escapeHtml(diagnosisText)}</div>` : '';
          if(strongLabels.has(x.label) && x.wrong===1 && x.concepts.length===1){
            return `<li><strong>${escapeHtml(x.concepts[0])}</strong> — one missed concept within an otherwise strong ${escapeHtml(x.label)} round.${diagnosis}</li>`;
          }
          const concepts=x.concepts.slice(0,3).map(escapeHtml).join('; ');
          return `<li><strong>${escapeHtml(x.label)}</strong> — ${x.wrong}/${x.total} missed${concepts?`: ${concepts}`:''}.${diagnosis}</li>`;
        }).join('')}</ol>`
      : '<div class="diagnostic-muted">No review priority from this round.</div>';

    const patterns=[diag.difficultyPattern,diag.reasoningPattern].filter(Boolean);
    const patternHtml=patterns.length ? `<div class="diagnostic-pattern">${patterns.map(escapeHtml).join(' ')}</div>` : '';

    return `<div class="diagnostic-feedback" id="diagnosticFeedback">
      <div class="diagnostic-section"><div class="diagnostic-label">Strongest evidence</div>${strengthHtml}</div>
      <div class="diagnostic-section"><div class="diagnostic-label">Review first</div>${reviewHtml}</div>
      ${patternHtml}
    </div>`;
  }

  async function enhanceRoundDiagnostics(items){
    const target=document.getElementById('diagnosticFeedback');
    if(!target) return;
    const payload={
      items:items.map((item,index)=>({
        q:index+1,
        qid:item.q.id,
        lectureArea:lectureAreaLabel(item.q),
        concept:item.q.concept,
        difficulty:item.q.difficulty,
        correct:!!item.r.correct,
        selectedText:item.q.options[item.r.selected]||'',
        correctText:item.q.options[item.q.answer]||'',
        courseExplanation:item.q.explanation||'',
        reasoning:item.attempt?.studentReasoning||null,
        priorTutorDiagnosis:usableTutorDiagnosis(item.attempt)
      }))
    };
    try{
      const controller=new AbortController(); const timer=setTimeout(()=>controller.abort(),9000);
      const res=await fetch('/api/round-summary',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal:controller.signal});
      clearTimeout(timer);
      if(!res.ok) return;
      const data=await res.json();
      if(!data || (!Array.isArray(data.strongestAreas) && !Array.isArray(data.reviewPriorities))) return;
      const strongest=Array.isArray(data.strongestAreas)&&data.strongestAreas.length
        ? `<ul>${data.strongestAreas.slice(0,2).map(x=>`<li><strong>${escapeHtml(x.label||'')}</strong>${x.evidence?` — ${escapeHtml(x.evidence)}`:''}</li>`).join('')}</ul>`
        : '<div class="diagnostic-muted">No clear strength can be supported from this round.</div>';
      const review=Array.isArray(data.reviewPriorities)&&data.reviewPriorities.length
        ? `<ol>${data.reviewPriorities.slice(0,3).map(x=>`<li><strong>${escapeHtml(x.label||'')}</strong>${x.evidence?` — ${escapeHtml(x.evidence)}`:''}</li>`).join('')}</ol>`
        : '<div class="diagnostic-muted">No review priority from this round.</div>';
      const pattern=data.reasoningPattern ? `<div class="diagnostic-pattern">${escapeHtml(data.reasoningPattern)}</div>` : '';
      target.innerHTML=`<div class="diagnostic-section"><div class="diagnostic-label">Strongest evidence</div>${strongest}</div><div class="diagnostic-section"><div class="diagnostic-label">Review first</div>${review}</div>${pattern}`;
    }catch(e){}
  }

  function renderRoundSummary(topic,items){
    const correct=items.filter(x=>x.r.correct).length;
    const wrong=items.filter(x=>!x.r.correct);
    const rows=items.map((item,index)=>{
      const q=item.q, r=item.r, attempt=item.attempt;
      const studentReasoning=attempt?.studentReasoning !== undefined && attempt?.studentReasoning !== null && attempt.studentReasoning !== ''
        ? `<div class="student-reasoning">${escapeHtml(attempt.studentReasoning)}</div>`
        : '<span class="no-reasoning">Not provided</span>';
      const correctAnswer=`<strong>${q.answer} — ${escapeHtml(q.options[q.answer])}</strong>`;
      return `<tr><td>${index+1}</td><td>${escapeHtml(q.concept || topicLabelForQuestion(q))}</td><td><span class="result-pill ${r.correct?'correct':'wrong'}">${r.correct?'Correct':'Incorrect'}</span></td><td>${correctAnswer}</td><td>${r.correct?'—':studentReasoning}</td></tr>`;
    }).join('');
    const diagnostics=buildRoundDiagnostics(items);
    els.main.innerHTML=`
      <div class="page summary-page">
        <div class="page-head"><div><h1>${escapeHtml(topic.short)}</h1></div></div>
        <div class="summary-score">${correct} / ${items.length}</div>
        <div class="summary-sub">${fmtPct(correct,items.length)} correct</div>
        <section class="panel summary-panel">
          <div class="panel-title"><h2>Round summary</h2></div>
          <div class="summary-table-wrap"><table class="summary-table"><thead><tr><th>Q</th><th>Topic</th><th>Result</th><th>Correct answer</th><th>Student reasoning</th></tr></thead><tbody>${rows}</tbody></table></div>
          ${renderDiagnosticFeedback(diagnostics)}
        </section>
        <div class="question-actions"><button class="secondary-button" id="summaryOverview" type="button">Overview</button>${wrong.length?'<button class="primary-button" id="summaryReview" type="button">Review missed</button>':''}</div>
      </div>`;
    document.getElementById('summaryOverview').addEventListener('click', renderDashboard);
    document.getElementById('summaryReview')?.addEventListener('click', startMissedReview);
    els.main.scrollTop = 0;
    enhanceRoundDiagnostics(items);
  }

  function finishRound(){
    const round=currentRound();
    if (!round) return renderDashboard();
    const items = round.questionIds.map(id => {
      const q=qById.get(id), r=round.responses[id];
      const attempt=r ? store.attempts.find(a=>a.id===r.attemptId) : null;
      return {q,r,attempt};
    }).filter(x=>x.q && x.r);
    const topic=round.questionIds.length ? roundTopicMeta(round,qById.get(round.questionIds[0])) : {short:'Practice'};
    const roundRecord={id:round.id,topic:topic.short,completedAt:Date.now(),questionIds:round.questionIds.slice()};
    store.activeRound=null; store.lastRoundSummary=roundRecord; saveStore(); clearTutorFlash(); hideTutorNudge(); setTutorPlaceholder(false); pendingReasoningAttemptId=null;
    view='summary';
    syncTutorAvailability();
    renderRoundSummary(topic,items);
  }

  function renderHistory(){
    const attempts=store.attempts.slice().sort((a,b)=>b.timestamp-a.timestamp);
    const filtered=historyFilter==='wrong'?attempts.filter(a=>!a.correct):attempts;
    els.main.innerHTML=`
      <div class="page">
        <button class="back" id="historyDashboard" type="button">${icon('arrow','back-arrow')} Dashboard</button>
        <div class="page-head"><h1>Question history</h1></div>
        <div class="history-controls"><button class="filter-button ${historyFilter==='all'?'active':''}" data-filter="all">All</button><button class="filter-button ${historyFilter==='wrong'?'active':''}" data-filter="wrong">Incorrect</button></div>
        ${filtered.length?`<div class="history-table-wrap" role="region" aria-label="Past attempts" tabindex="0"><table class="history-table"><thead><tr><th>Date</th><th>Question</th><th>Answer</th><th>Result</th><th></th></tr></thead><tbody>${filtered.map(a=>{
          const q=qById.get(a.qid); if(!q) return '';
          const selectedText = q.options && q.options[a.selected] ? q.options[a.selected] : '';
          const practiceAction=!a.correct?`<button class="history-practice-button" type="button" data-practice-concept="${q.id}">Practice this concept</button>`:'';
          return `<tr class="${a.correct?'':'history-wrong-row'}"><td>${escapeHtml(fmtDate(a.timestamp))}</td><td><div class="history-question">${escapeHtml(q.stem)}</div>${a.studentReasoning?`<div class="history-reasoning">Reasoning: ${escapeHtml(a.studentReasoning)}</div>`:''}</td><td>${escapeHtml(selectedText)}</td><td><span class="result-pill ${a.correct?'correct':'wrong'}">${a.correct?'Correct':'Incorrect'}</span></td><td>${practiceAction}</td></tr>`;
        }).join('')}</tbody></table></div>`:'<div class="empty">No attempts yet.</div>'}
      </div>`;
    els.main.querySelector('#historyDashboard').addEventListener('click',renderDashboard);
    els.main.querySelectorAll('[data-filter]').forEach(btn => btn.addEventListener('click',()=>{historyFilter=btn.dataset.filter;renderHistory();}));
    els.main.querySelectorAll('[data-practice-concept]').forEach(btn=>btn.addEventListener('click',()=>startConceptPractice(btn.dataset.practiceConcept)));
  }

  function setTutorPlaceholder(reasoning){
    els.tutorInput.placeholder = reasoning ? REASONING_TUTOR_PLACEHOLDER : DEFAULT_TUTOR_PLACEHOLDER;
  }

  function tutorShouldBeAvailable(){
    return view === 'practice' && !!store.activeRound && !store.activeRound.paused;
  }

  function hideTutorNudge(){
    els.tutorNudge.classList.remove('visible');
    els.tutorNudge.setAttribute('aria-hidden','true');
    els.tutorNudge.textContent='';
    els.tutorPullTab.classList.remove('attention-blue');
  }

  function showTutorNudge(text){
    if(!text || !tutorShouldBeAvailable() || !els.tutorPanel.classList.contains('collapsed')){
      hideTutorNudge();
      return;
    }
    const actions=els.main.querySelector('.question-actions');
    if(!actions){
      hideTutorNudge();
      return;
    }
    // Put the Tutor prompt before the other question controls (for example, before Skip reasoning).
    if(els.tutorNudge.parentElement!==actions || els.tutorNudge!==actions.firstElementChild) actions.prepend(els.tutorNudge);
    els.tutorNudge.innerHTML=`<img class="tutor-nudge-avatar" src="tutor-avatar.png" alt=""><span class="tutor-nudge-copy"><span class="tutor-nudge-text"></span></span>`;
    const nudgeText=els.tutorNudge.querySelector('.tutor-nudge-text');
    if(nudgeText) nudgeText.textContent=text;
    els.tutorNudge.setAttribute('aria-label',`Tutor says: ${text} Open Tutor`);
    els.tutorNudge.classList.add('visible');
    els.tutorNudge.setAttribute('aria-hidden','false');
    els.tutorPullTab.classList.add('attention-blue');
  }

  function pendingTutorNudgePrompt(){
    const round=currentRound(), q=currentQuestion();
    if(!round || !q) return '';
    const response=round.responses[q.id];
    if(response && pendingReasoningAttemptId){
      return response.correct
        ? 'Correct. What reasoning led you to that answer?'
        : `What led you to choose ${response.selected}?`;
    }
    if(!response && consecutiveWrongBeforeCurrent() > 3){
      return DEFAULT_TUTOR_PROMPT;
    }
    return '';
  }

  function syncTutorAvailability(){
    const available=tutorShouldBeAvailable();
    els.layout.classList.toggle('tutor-unavailable',!available);
    els.tutorPanel.classList.toggle('unavailable',!available);
    els.tutorMobileToggle.classList.toggle('hidden',!available);
    if(!available){
      els.tutorPanel.classList.remove('mobile-open');
      els.tutorPullTab.classList.remove('visible','flash');
      els.tutorPullTab.setAttribute('aria-hidden','true');
      hideTutorNudge();
      return;
    }
    const desktop=!window.matchMedia('(max-width:1100px)').matches;
    const collapsed=els.tutorPanel.classList.contains('collapsed');
    const showTab=desktop && collapsed;
    els.tutorPullTab.classList.toggle('visible',showTab);
    els.tutorPullTab.setAttribute('aria-hidden',showTab?'false':'true');
    if(!showTab) hideTutorNudge();
  }

  function clearTutorFlash(){
    els.tutorPanel.classList.remove('flash');
    els.tutorPullTab.classList.remove('flash');
  }
  function flashTutorOnce(){
    clearTutorFlash();
    void els.tutorPanel.offsetWidth;
    void els.tutorPullTab.offsetWidth;
    els.tutorPanel.classList.add('flash');
  }
  els.tutorPanel.addEventListener('animationend', e => {
    if (e.animationName === 'tutor-flash') els.tutorPanel.classList.remove('flash');
  });
  els.tutorPullTab.addEventListener('animationend', e => {
    if (e.animationName === 'tutor-tab-flash') els.tutorPullTab.classList.remove('flash');
  });

  // Dismiss a floating Tutor nudge on the student's next click anywhere.
  // pointerdown fires before a click can create a new nudge, so newly shown
  // prompts are not immediately dismissed by the same interaction.
  document.addEventListener('pointerdown', (e) => {
    if (els.tutorNudge.contains(e.target)) return;
    if (els.tutorNudge.classList.contains('visible')) hideTutorNudge();
  });

  function addTutorMessage(role,text){
    tutorMessages.push({role,text});
    renderTutorMessages();
  }

  function renderTutorMessages(){
    els.chatMessages.innerHTML=tutorMessages.map(m=>`<div class="message ${m.role}">${escapeHtml(m.text)}</div>`).join('');
    els.chatMessages.scrollTop=els.chatMessages.scrollHeight;
  }

  function saveReasoningIfPending(text){
    if(!pendingReasoningAttemptId) return null;
    const attemptId=pendingReasoningAttemptId;
    const a=store.attempts.find(x=>x.id===attemptId);
    if(a && a.studentReasoning == null){a.studentReasoning=text;saveStore();}
    pendingReasoningAttemptId=null;
    return attemptId;
  }

  function saveReasoningDiagnosis(attemptId,text){
    if(!attemptId || !text) return;
    const a=store.attempts.find(x=>x.id===attemptId);
    if(!a) return;
    a.reasoningDiagnosis=String(text).trim();
    saveStore();
  }

  function tokenize(s){
    return String(s).toLowerCase().replace(/[^a-z0-9æøåäöü\s-]/gi,' ').split(/\s+/).filter(w=>w.length>3 && !['what','which','when','where','this','that','with','from','about','does','have','your','would','could','should','there','their','they','them','into','than','then'].includes(w));
  }

  function normalizedTutorText(value){
    return String(value||'').toLowerCase().replace(/[^a-z0-9æøåäöü\s-]/gi,' ').replace(/\s+/g,' ').trim();
  }

  function safeTutorFocus(q){
    if(!q) return 'the relevant course concept';
    const broad=lectureAreaLabel(q) || topicLabelForQuestion(q) || 'the relevant course concept';
    let concept=String(q.concept||'').replace(/\s*\([^)]*\)\s*/g,' ').replace(/\s+/g,' ').trim();
    if(!concept) return broad;
    const normConcept=normalizedTutorText(concept);
    const options=Object.values(q.options||{}).map(normalizedTutorText);
    const exactish=options.filter(o=>normConcept && (o.includes(normConcept)||normConcept.includes(o))).length;
    const correct=normalizedTutorText((q.options||{})[q.answer]||'');
    const conceptTokens=tokenize(concept);
    const correctTokens=new Set(tokenize(correct));
    const overlap=conceptTokens.length ? conceptTokens.filter(t=>correctTokens.has(t)).length/conceptTokens.length : 0;
    if(exactish===1 || overlap>=0.75) return broad;
    return concept;
  }

  function tutorStudentIsUnsure(message){
    return /\b(i don['’]?t know|do not know|idk|no idea|not sure|unsure|i have no clue|don['’]?t remember)\b/i.test(String(message||''));
  }

  function tutorAsksForAnswer(message){
    const m=String(message||'');
    return /\b(is|would|could)\s+(?:option\s*)?[abcd]\b/i.test(m)
      || /\bwhich\s+(?:answer|option)\b/i.test(m)
      || /\b(?:tell|give)\s+me\s+(?:the\s+)?answer\b/i.test(m)
      || /\bwhat(?:'s| is)\s+the\s+(?:correct\s+)?answer\b/i.test(m);
  }

  function localTutorReply(message, reasoningMode){
    const q=currentQuestion(); const round=currentRound();
    const response=q && round ? round.responses[q.id] : null;
    const focus=safeTutorFocus(q);

    if(q && round && !response){
      if(tutorAsksForAnswer(message)){
        return `I won't confirm an option before you submit it. Using ${focus}, what is your reasoning?`;
      }
      if(tutorStudentIsUnsure(message)){
        return `Make your best guess. What do you think ${focus} is trying to explain or help a manager analyze?`;
      }
      const priorConceptPrompt=tutorMessages.some(m=>m.role==='assistant' && (m.text.includes('how would you explain') || m.text.includes('What do you think')));
      if(priorConceptPrompt){
        return `Use your current understanding as a working explanation for now. What part of the question seems most important when you apply ${focus}?`;
      }
      return `This question turns on ${focus}. Before choosing, how would you explain what that concept is about in your own words?`;
    }

    if(reasoningMode && q && round && response){
      if(response.correct){
        return `Thanks. The course explanation is: ${q.explanation} How would you restate the key connection in your own words?`;
      }
      return `${q.explanation} Which part of that explanation differs from the reasoning you used?`;
    }

    if(q && round && response){
      return `${q.explanation} How would you restate that concept in your own words?`;
    }

    return 'I cannot answer that confidently from the local course material in this quiz bank.';
  }

  async function askTutor(message, reasoningMode){
    const q=currentQuestion(); const round=currentRound();
    const response=round && q ? round.responses[q.id] : null;
    const attempt=response ? store.attempts.find(a=>a.id===response.attemptId) : null;
    const payload={
      message,
      reasoningMode,
      answered:!!response,
      selected:response?.selected || null,
      studentReasoning:attempt?.studentReasoning || null,
      phase:!response ? 'pre_answer' : (reasoningMode ? 'post_answer_reasoning' : 'post_answer_discussion'),
      question:q ? {id:q.id,lecture:q.lecture,concept:q.concept,stem:q.stem,options:q.options,answer:q.answer,explanation:q.explanation} : null,
      history:tutorMessages.slice(-8)
    };
    try{
      const controller=new AbortController(); const timer=setTimeout(()=>controller.abort(),9000);
      const res=await fetch('/api/tutor',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal:controller.signal});
      clearTimeout(timer);
      if(!res.ok) throw new Error('Tutor unavailable');
      const data=await res.json();
      if(data && data.reply) return data.reply;
      throw new Error('Empty tutor response');
    }catch(e){
      return localTutorReply(message,reasoningMode);
    }
  }

  els.tutorForm.addEventListener('submit',async e=>{
    e.preventDefault(); if(tutorBusy) return;
    const rawMessage=els.tutorInput.value;
    const message=rawMessage.trim(); if(!message) return;
    const reasoningMode=!!pendingReasoningAttemptId;
    const reasoningAttemptId=saveReasoningIfPending(rawMessage);
    if(reasoningAttemptId) revealWrongResponseForAttempt(reasoningAttemptId);
    addTutorMessage('user',message); els.tutorInput.value=''; clearTutorFlash(); hideTutorNudge(); setTutorPlaceholder(false);
    tutorBusy=true; els.tutorInput.disabled=true;
    const reply=await askTutor(message,reasoningMode);
    if(reasoningAttemptId) saveReasoningDiagnosis(reasoningAttemptId,reply);
    addTutorMessage('assistant',reply);
    tutorBusy=false; els.tutorInput.disabled=false; els.tutorInput.focus();
  });

  function setTutorCollapsed(collapsed){
    els.tutorPanel.classList.toggle('collapsed',collapsed);
    els.layout.classList.toggle('tutor-collapsed',collapsed);
    els.collapseTutor.setAttribute('aria-expanded',collapsed?'false':'true');
    els.collapseTutor.setAttribute('aria-label',collapsed?'Open tutor':'Collapse tutor');
    syncTutorAvailability();
    if(collapsed){
      const prompt=pendingTutorNudgePrompt();
      if(prompt) showTutorNudge(prompt);
    }else{
      hideTutorNudge();
      if(tutorShouldBeAvailable()) requestAnimationFrame(()=>els.tutorInput.focus());
    }
  }

  els.collapseTutor.addEventListener('click',()=>{
    if(window.matchMedia('(max-width:1100px)').matches){
      els.tutorPanel.classList.remove('mobile-open');
      return;
    }
    setTutorCollapsed(!els.tutorPanel.classList.contains('collapsed'));
  });
  els.tutorNudge.addEventListener('click',()=>setTutorCollapsed(false));
  els.tutorPullTab.addEventListener('click',()=>setTutorCollapsed(false));
  els.tutorMobileToggle.addEventListener('click',()=>{
    if(!tutorShouldBeAvailable()) return;
    if(els.tutorPanel.classList.contains('collapsed')) setTutorCollapsed(false);
    els.tutorPanel.classList.toggle('mobile-open');
  });
  window.addEventListener('resize',syncTutorAvailability);

  setTutorPlaceholder(false);
  renderTutorMessages();
  if(store.activeRound){
    if(store.activeRound.paused) setView('dashboard');
    else { setTutorCollapsed(true); setView('practice'); }
  }else{
    setView('dashboard');
  }
})();
