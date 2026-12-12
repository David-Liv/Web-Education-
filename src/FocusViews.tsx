import {useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {ui, useInterfaceLanguage} from './i18n';
import {Badge, Icon, Modal, Progress} from './components';
import {useApp} from './state';
import {api} from './api/client';
import type {Task} from './types';
import {clock, OPEN_FOCUS_PRESETS, type FocusSession} from './focus-core';
import type {useFocus as useFocusContext} from './focus';

type FocusValue = ReturnType<typeof useFocusContext>;

// Bind once at module scope so the views never import the provider at runtime.
export function createFocusViews(useFocus: typeof useFocusContext, formatAwayDuration: (seconds: number) => string) {
  function FocusPill() {
    useInterfaceLanguage();
    const {db, applyTask, refreshStudent, toast} = useApp();
    const {session, completed, remaining, running, isOpenActive, pause, resume, stop, setImmersive, dismissCompleted} = useFocus();
    if (isOpenActive || completed?.mode === 'open' || (!session && !completed)) return null;
    if (!session && completed) {
      const pendingTask = completed.taskId ? db.tasks.find(t => t.id === completed.taskId && t.status !== 'done') : undefined;
      const markDone = async () => {
        dismissCompleted();
        if (!pendingTask) return;
        applyTask({...pendingTask, status: 'done'});
        try {
          const saved = await api<Task>(`/tasks/${pendingTask.id}`, 'PATCH', {status: 'done'});
          applyTask(saved);
          void refreshStudent().catch(() => {});
          toast('又完成了一小步！');
        } catch (err) {
          applyTask(pendingTask);
          toast((err as Error).message, 'error');
        }
      };
      return (
        <div className="focus-pill completed" role="status" aria-label={ui('專注溫習')}>
          <Icon name="checkCircle" size={16}/>
          <span className="focus-pill-label">{ui('已完成：{0}', [ui(completed.label)])}</span>
          {pendingTask && (
            <button type="button" className="focus-pill-complete" onClick={() => void markDone()}>
              {ui('標記任務完成')}
            </button>
          )}
          <button type="button" className="icon-btn" aria-label={ui('關閉專注提示')} title={ui('關閉專注提示')} onClick={dismissCompleted}>
            <Icon name="x" size={16}/>
          </button>
        </div>
      );
    }
    const activeSession = session!;
    const done = 1 - remaining / activeSession.totalSeconds;
    return (
      <div className={`focus-pill ${running ? '' : 'paused'}`} role="group" aria-label={ui('專注溫習')}>
        <span className="focus-pill-track" aria-hidden="true"><span style={{transform: `scaleX(${done})`}}/></span>
        <Icon name="clock" size={16}/>
        <span className="focus-pill-label">{ui(activeSession.label)}</span>
        <time className="focus-pill-time" aria-live="off">{clock(remaining)}</time>
        <button type="button" className="icon-btn" aria-label={running ? ui('暫停') : ui('繼續專注')} title={running ? ui('暫停') : ui('繼續專注')} onClick={running ? pause : resume}>
          <Icon name={running ? 'pause' : 'play'} size={16}/>
        </button>
        <button
          type="button"
          className={`icon-btn ${activeSession.immersive ? 'active' : ''}`}
          aria-label={ui('沉浸書桌模式')}
          aria-pressed={activeSession.immersive}
          title={activeSession.immersive ? ui('顯示導覽與工具列') : ui('開啟沉浸書桌')}
          onClick={() => setImmersive(!activeSession.immersive)}
        >
          <Icon name={activeSession.immersive ? 'minimize' : 'maximize'} size={15}/>
        </button>
        <button type="button" className="icon-btn" aria-label={ui('結束專注')} title={ui('結束專注')} onClick={stop}>
          <Icon name="x" size={16}/>
        </button>
      </div>
    );
  }

  function FocusGuardBar() {
    useInterfaceLanguage();
    const focus = useFocus();
    return focus.isOpenActive && focus.session ? <ActiveGuardBar focus={focus} session={focus.session}/> : null;
  }

  function ActiveGuardBar({focus, session}: {focus: FocusValue; session: FocusSession}) {
    const {remaining, running, isFullscreen, fullscreenSupported, keyboardLocked, scratch,
      cancelConfirmOpen, pause, resume, cancelOpen, setScratch, openCancelConfirm,
      closeCancelConfirm, enterFullscreen} = focus;
    const [scratchOpen, setScratchOpen] = useState(false);

    const leaveCount = session.leaveCount ?? 0;
    const awaySeconds = session.awaySeconds ?? 0;
    const done = Math.max(0, Math.min(1, 1 - remaining / session.totalSeconds));
    const statusLabel = !running
      ? ui('已暫停')
      : isFullscreen
        ? (keyboardLocked ? ui('全屏防誤觸鎖定中') : ui('全屏專注中'))
        : ui('頁內專注監測中');

    return (
      <>
        <div className={`focus-guard-bar ${running ? '' : 'paused'}`} role="region" aria-label={ui('自由專注鎖屏狀態列')}>
          <span className="focus-guard-track" aria-hidden="true"><span style={{transform: `scaleX(${done})`}}/></span>
          <div className="focus-guard-main">
            <span className={`focus-guard-badge ${isFullscreen && running ? 'locked' : ''}`}>
              <Icon name={running ? 'lock' : 'pause'} size={13}/>
              <span>{statusLabel}</span>
            </span>
            <strong className="focus-guard-label">{ui(session.label)}</strong>
            <time className="focus-guard-time" aria-live="off">{clock(remaining)}</time>
            <span className={`focus-guard-stat ${leaveCount > 0 ? 'warn' : 'clean'}`}>
              <Icon name={leaveCount > 0 ? 'alert' : 'checkCircle'} size={13}/>
              <span>
                {leaveCount === 0
                  ? ui('0 次離開')
                  : ui('離開 {0} 次 · {1}', [leaveCount, formatAwayDuration(awaySeconds)])}
              </span>
            </span>
          </div>
          <div className="focus-guard-actions">
            <button
              type="button"
              className={`btn ghost small-btn focus-guard-btn ${scratch.trim() ? 'has-note' : ''}`}
              onClick={() => setScratchOpen(true)}
            >
              <Icon name="pencil" size={14}/>
              <span>{ui('卡點便條')}</span>
            </button>
            {fullscreenSupported && !isFullscreen && (
              <button type="button" className="btn secondary small-btn focus-guard-btn" onClick={enterFullscreen}>
                <Icon name="maximize" size={14}/>
                <span>{ui('進入全屏')}</span>
              </button>
            )}
            <button type="button" className="btn secondary small-btn focus-guard-btn" onClick={running ? pause : resume}>
              <Icon name={running ? 'pause' : 'play'} size={14}/>
              <span>{running ? ui('暫停') : ui('繼續專注')}</span>
            </button>
            <button type="button" className="btn ghost small-btn focus-guard-cancel" onClick={openCancelConfirm}>
              {ui('取消專注')}
            </button>
          </div>
        </div>

        {scratchOpen && (
          <Modal
            title={ui('卡點暫存便條')}
            subtitle={ui('先記下剛才卡住的題號或概念，不用急著打斷專注，完成後可一鍵帶去提問。')}
            onClose={() => setScratchOpen(false)}
          >
            <textarea
              className="question-answer-input"
              rows={4}
              maxLength={240}
              value={scratch}
              onChange={e => setScratch(e.target.value)}
              placeholder={ui('記下剛才卡住的題號或概念，完成後可一鍵帶去提問…')}
            />
            <div className="modal-actions">
              {scratch && (
                <button type="button" className="btn ghost" onClick={() => setScratch('')}>
                  {ui('清除暫存便條')}
                </button>
              )}
              <button type="button" className="btn primary" onClick={() => setScratchOpen(false)}>
                {ui('返回繼續學習')}
              </button>
            </div>
          </Modal>
        )}

        {cancelConfirmOpen && (
          <Modal
            title={ui('取消自由專注確認')}
            onClose={closeCancelConfirm}
          >
            <p><strong>{ui('還剩 {0}，確定要取消這段自由專注嗎？', [clock(remaining)])}</strong></p>
            <p className="muted small" style={{marginTop: 8}}>
              {ui('取消後將退出全屏並解除專注限制，未完成的計時不會計入今日自由專注。')}
            </p>
            {leaveCount > 0 && (
              <p className="muted small" style={{marginTop: 8}}>
                {ui('目前紀錄：離開畫面 {0} 次，累計約 {1}。', [leaveCount, formatAwayDuration(awaySeconds)])}
              </p>
            )}
            <div className="modal-actions">
              <button type="button" className="btn primary" onClick={closeCancelConfirm}>
                {ui('繼續專注')}
              </button>
              <button type="button" className="btn secondary" onClick={cancelOpen}>
                {ui('確認取消並離開')}
              </button>
            </div>
          </Modal>
        )}
      </>
    );
  }

  function OpenFocusModal() {
    useInterfaceLanguage();
    const {launcherOpen, closeLauncher, startOpen, todayOpenMinutes} = useFocus();
    const [minutes, setMinutes] = useState(25);
    const [customLabel, setCustomLabel] = useState('');
    if (!launcherOpen) return null;
    return (
      <Modal
        title={ui('開啟自由專注')}
        subtitle={ui('進入全屏專注模式，同時可在站內自由看課題、做測驗、問 AI 或溫習筆記。')}
        onClose={closeLauncher}
      >
        <div className="open-focus-presets" role="radiogroup" aria-label={ui('選擇專注時長')}>
          {OPEN_FOCUS_PRESETS.map(preset => (
            <button
              type="button"
              key={preset.minutes}
              role="radio"
              aria-checked={minutes === preset.minutes}
              className={`open-focus-preset ${minutes === preset.minutes ? 'selected' : ''}`}
              onClick={() => setMinutes(preset.minutes)}
            >
              <strong>{ui('{0} 分鐘', [preset.minutes])}</strong>
              <small>{ui(preset.hint)}</small>
            </button>
          ))}
        </div>
        <label className="field" style={{marginTop: 16}}>
          <span>{ui('這段時間想專注甚麼？（可留空）')}</span>
          <input
            value={customLabel}
            maxLength={60}
            onChange={e => setCustomLabel(e.target.value)}
            placeholder={ui('例如：2023 Maths Paper 2 操卷、中文範文重溫')}
          />
        </label>
        {todayOpenMinutes > 0 && (
          <p className="open-focus-tally">
            <Icon name="checkCircle" size={15}/>
            <span>{ui('今日已完成 {0} 分鐘自由專注', [todayOpenMinutes])}</span>
          </p>
        )}
        <div className="info-callout" style={{marginBottom: 0}}>
          <Icon name="lock"/>
          <p>{ui('開始後會進入瀏覽器全屏，你仍可自由探索站內所有頁面；站外連結會暫時攔截，切換分頁／視窗或退出全屏會即時提醒並記錄次數與時長。瀏覽器無法封鎖系統級熱鍵（如 Win 鍵），支援的桌面瀏覽器會自動防誤觸 Esc 及開關分頁快捷鍵；中途退出須按「取消專注」並再次確認。')}</p>
        </div>
        <div className="modal-actions">
          <button type="button" className="btn secondary" onClick={closeLauncher}>{ui('稍後再說')}</button>
          <button
            type="button"
            className="btn primary"
            onClick={() => startOpen(minutes, customLabel.trim() || '自由專注溫習')}
          >
            <Icon name="maximize" size={16}/>
            {ui('進入全屏自由專注')}
          </button>
        </div>
      </Modal>
    );
  }

  function FocusDeskOverlay() {
    useInterfaceLanguage();
    const navigate = useNavigate();
    const focus = useFocus();
    const {session, completed, todayOpenMinutes, scratch, setScratch, dismissCompleted} = focus;

    if (!session && completed?.mode === 'open') {
      const trimmedScratch = scratch.trim();
      const leaveCount = completed.leaveCount ?? 0;
      const awaySeconds = completed.awaySeconds ?? 0;
      const askAi = () => {
        const prompt = trimmedScratch;
        dismissCompleted();
        if (prompt) setScratch('');
        navigate('/learn', prompt ? {state: {initialPrompt: prompt}} : undefined);
      };
      const askForum = () => {
        const prompt = trimmedScratch;
        dismissCompleted();
        if (prompt) setScratch('');
        navigate('/forum', prompt ? {
          state: {
            composeDraft: {
              flair: 'help',
              title: prompt.slice(0, 60),
              body: prompt,
            },
          },
        } : undefined);
      };
      return (
        <section className="focus-desk-lock completed" role="dialog" aria-modal="true" aria-labelledby="focus-desk-heading">
          <div className="focus-desk-inner">
            <header className="focus-desk-top">
              <Badge tone="green">{ui('自由專注已完成')}</Badge>
              {todayOpenMinutes > 0 && (
                <span className="focus-desk-tally">{ui('今日已完成 {0} 分鐘自由專注', [todayOpenMinutes])}</span>
              )}
            </header>
            <div className="focus-desk-stage">
              <h1 id="focus-desk-heading">{ui('這 {0} 分鐘，你完整留給了自己。', [completed.minutes ?? 25])}</h1>
              <p className="focus-desk-subtitle">{ui('已完成「{0}」· 先喝口水、讓眼睛休息一下。', [ui(completed.label)])}</p>
              <div className={`focus-report-card ${leaveCount === 0 ? 'clean' : 'noted'}`}>
                <Icon name={leaveCount === 0 ? 'checkCircle' : 'alert'} size={18}/>
                <div>
                  <strong>
                    {leaveCount === 0
                      ? ui('全程保持專注 · 0 次離開畫面')
                      : ui('本次離開畫面 {0} 次 · 累計約 {1}', [leaveCount, formatAwayDuration(awaySeconds)])}
                  </strong>
                  <small>
                    {leaveCount === 0
                      ? ui('整個時段沒有切換分頁、離開視窗或退出全屏。')
                      : ui('每次察覺分心並把自己拉回站內，都是在訓練專注力。')}
                  </small>
                </div>
              </div>
              <div className="focus-parking-lot">
                <label htmlFor="focus-scratch-done">
                  <Icon name="pencil" size={14}/>
                  <span>{ui('卡點暫存便條')}</span>
                </label>
                <div className="focus-parking-row">
                  <input
                    id="focus-scratch-done"
                    value={scratch}
                    onChange={e => setScratch(e.target.value)}
                    placeholder={ui('剛才操卷或溫習有卡住的題目嗎？寫在這裡可一鍵帶去提問…')}
                  />
                  {scratch && (
                    <button type="button" className="icon-btn" aria-label={ui('清除暫存便條')} onClick={() => setScratch('')}>
                      <Icon name="x" size={15}/>
                    </button>
                  )}
                </div>
                {trimmedScratch && (
                  <div className="focus-handoff-actions">
                    <button type="button" className="btn secondary small-btn" onClick={askAi}>
                      <Icon name="chat" size={15}/>
                      {ui('帶去 AI 學習室提問')}
                    </button>
                    <button type="button" className="btn secondary small-btn" onClick={askForum}>
                      <Icon name="forum" size={15}/>
                      {ui('去同學討論區提問')}
                    </button>
                  </div>
                )}
              </div>
              <div className="focus-desk-controls">
                <button type="button" className="btn primary" onClick={dismissCompleted}>
                  {ui('返回學習書桌')}
                  <Icon name="arrow" size={16}/>
                </button>
              </div>
            </div>
            <p className="focus-desk-foot">{ui('自由專注只保存在此瀏覽器，不計入已記錄學習分鐘或掌握證據。')}</p>
          </div>
        </section>
      );
    }

    return focus.isFullscreenShieldOpen && session ? <FullscreenShield focus={focus} session={session}/> : null;
  }

  function FullscreenShield({focus, session}: {focus: FocusValue; session: FocusSession}) {
    const {remaining, running, todayOpenMinutes, pause, cancelOpen, enterFullscreen} = focus;
    const [confirmCancel, setConfirmCancel] = useState(false);

    const progressPct = ((session.totalSeconds - remaining) / session.totalSeconds) * 100;
    const leaveCount = session.leaveCount ?? 0;
    const awaySeconds = session.awaySeconds ?? 0;

    return (
      <section className={`focus-desk-lock ${running ? '' : 'paused'}`} role="dialog" aria-modal="true" aria-labelledby="focus-desk-heading">
        <div className="focus-desk-inner">
          <header className="focus-desk-top">
            <div className="focus-desk-badges">
              <Badge tone="amber">{ui('已退出全屏專注')}</Badge>
              {todayOpenMinutes > 0 && (
                <span className="focus-desk-tally">{ui('今日已完成 {0} 分鐘自由專注', [todayOpenMinutes])}</span>
              )}
            </div>
          </header>

          <div className="focus-desk-stage">
            <h1 id="focus-desk-heading">{ui(session.label)}</h1>
            <p className="focus-desk-subtitle">
              {ui('自由專注仍在進行中，返回全屏後即可繼續自由瀏覽站內所有頁面。')}
            </p>
            <time className="focus-desk-clock" aria-live="off">{clock(remaining)}</time>
            <Progress value={progressPct} color="#9e7422" className="focus-desk-progress"/>

            {leaveCount > 0 && (
              <div className="focus-report-card noted">
                <Icon name="alert" size={18}/>
                <div>
                  <strong>{ui('本次已離開畫面 {0} 次 · 累計約 {1}', [leaveCount, formatAwayDuration(awaySeconds)])}</strong>
                  <small>{ui('點擊下方返回全屏，即可接續你剛才正在查看的頁面。')}</small>
                </div>
              </div>
            )}

            {!confirmCancel ? (
              <div className="focus-desk-controls">
                <button type="button" className="btn primary" onClick={enterFullscreen}>
                  <Icon name="maximize" size={16}/>
                  {ui('返回全屏繼續專注')}
                </button>
                <button type="button" className="btn secondary" onClick={pause}>
                  <Icon name="pause" size={16}/>
                  {ui('暫停計時')}
                </button>
                <button type="button" className="btn ghost focus-cancel-trigger" onClick={() => setConfirmCancel(true)}>
                  {ui('取消自由專注')}
                </button>
              </div>
            ) : (
              <div className="focus-cancel-gate" role="group" aria-label={ui('取消自由專注確認')}>
                <p>
                  <strong>{ui('還剩 {0}，確定要取消這段自由專注嗎？', [clock(remaining)])}</strong>
                  <small>{ui('取消後將退出全屏並解除專注限制，未完成的計時不會計入今日自由專注。')}</small>
                </p>
                <div className="focus-cancel-actions">
                  <button type="button" className="btn primary" onClick={() => setConfirmCancel(false)}>
                    {ui('繼續專注')}
                  </button>
                  <button type="button" className="btn secondary" onClick={cancelOpen}>
                    {ui('確認取消並離開')}
                  </button>
                </div>
              </div>
            )}
          </div>

          <p className="focus-desk-foot">
            {ui('瀏覽器無法封鎖 Windows／Alt+Tab 等系統熱鍵；離開全屏或切換視窗只在此瀏覽器記錄，不計入已記錄學習分鐘或掌握證據。')}
          </p>
        </div>
      </section>
    );
  }

  return {FocusPill, FocusGuardBar, OpenFocusModal, FocusDeskOverlay};
}
