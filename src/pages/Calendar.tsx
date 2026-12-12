import { ui, systemLabel, weekday, useInterfaceLanguage, readableDate } from "../i18n";
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useApp } from '../state';
import { api, realMode } from '../api/client';
import { addDays, dailyCapacity, dayOfWeek, minutesTime, timeMinutes } from '../domain';
import { Badge, Icon, Modal, PageHeading, Progress, SubjectIcon } from '../components';
import { hasPlanFeature } from '../billing-types';
import { CalendarTools } from './StudyWidgets';
import {calendarMoveIssue,calendarOrigin,canDragTask} from '../calendar-move';
import type {CalendarSlot} from '../calendar-move';
import {useCalendarDrag} from '../useCalendarDrag';
import type { PlanPreview, Task } from '../types';
export function CalendarPage() {
    useInterfaceLanguage();
    const { db, billing, catalog, mutate, toast,applyTask,refreshStudent } = useApp();
    const navigate = useNavigate();
    const canAiPlan = !realMode || hasPlanFeature(billing?.account.plan, 'ai-plan', db.pilot?.identity.role);
    const canAdvCalendar = !realMode || hasPlanFeature(billing?.account.plan, 'calendar-advanced', db.pilot?.identity.role);
    const [view, setView] = useState(() => window.innerWidth <= 900 ? 'day' : 'week');
    const [date, setDate] = useState(db.profile.date);
    const [task, setTask] = useState<Task | null>(null);
    const [adding, setAdding] = useState(false);
    const [preview, setPreview] = useState<PlanPreview | null>(null);
    const [busy, setBusy] = useState(false);
    const scroll = useRef<HTMLDivElement>(null);
    const headerScroll = useRef<HTMLDivElement>(null);
    const [pendingMove,setPendingMove]=useState<(CalendarSlot&{id:string})|null>(null);
    const currentDb=useRef(db);currentDb.current=db;
    const saving=useRef(false),mounted=useRef(true),undoNotice=useRef<(()=>void)|null>(null);
    useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;undoNotice.current?.()}},[]);
    const monday = addDays(date, -dayOfWeek(date));
    const days = view === 'day' ? [date] : Array.from({ length: 7 }, (_, i) => addDays(monday, i));
    const scheduled = db.tasks.map(t=>pendingMove?.id===t.id?{...t,...pendingMove}:t).filter(t => t.schedule !== 'floating' && !!t.start);
    const todayTasks = db.tasks.filter(t => t.date === date && t.kind !== 'exam');
    const todayMinutes = todayTasks.filter(t => t.status !== 'skipped' && t.schedule !== 'floating' && !!t.start).reduce((s, t) => s + t.minutes, 0);
    const capacity = dailyCapacity(db.profile, date);
    useEffect(() => { if (scroll.current) {
        const selectedTasks = scheduled.filter(t => t.date === date && t.kind !== 'exam');
        const starts = (selectedTasks.length ? selectedTasks : scheduled.filter(t => days.includes(t.date) && t.kind !== 'exam')).map(t => timeMinutes(t.start));
        scroll.current.scrollTop = Math.max(0, (starts.length ? Math.min(...starts) : 17 * 60) / 60 * 64 - 64);
    } }, [date, view]);
    const shift = (direction: number) => { if (view === 'month') {
        const d = new Date(date + 'T12:00:00Z');
        d.setUTCMonth(d.getUTCMonth() + direction);
        setDate(d.toISOString().slice(0, 10));
    }
    else
        setDate(addDays(date, direction * (view === 'week' ? 7 : 1))); };
    const plan = async () => { if (!canAiPlan) { toast('AI 學習計劃需要 Plus 或以上套餐', 'error', { action: { label: '查看套餐', run: () => navigate('/billing') } }); return; } setBusy(true); try {
        setPreview(await api<PlanPreview>('/plans/preview', 'POST'));
    }
    catch (e) {
        toast((e as Error).message, 'error');
    }
    finally {
        setBusy(false);
    } };
    const apply = async () => { setBusy(true); try {
        await mutate('/plans/apply', 'POST', { previewId: preview?.previewId });
        setPreview(null);
        setDate(db.profile.date);
        toast('兩週詳細計劃已加入日曆；已完成與鎖定任務會保留');
    }
    catch { }
    finally {
        setBusy(false);
    } };
    const moveTask=async(original:Task,to:CalendarSlot,undo=false)=>{
      if(saving.current||original.date===to.date&&original.start===to.start)return;
      const actual=currentDb.current.tasks.find(t=>t.id===original.id),issue=actual?calendarMoveIssue(actual,calendarOrigin(original),to,currentDb.current):'找不到任務';
      if(issue){toast(issue,'error');return}
      saving.current=true;undoNotice.current?.();undoNotice.current=null;setPendingMove({id:original.id,...to});
      try{
        const updated=await api<Task>(`/tasks/${original.id}`,'PATCH',{...to,moveFrom:calendarOrigin(original)});
        applyTask(updated);
        // An acknowledged save remains saved even if the follow-up refresh fails.
        try{await refreshStudent()}catch{}
        if(mounted.current){
          if(undo)toast('已撤銷移動','success',{duration:3000});
          else{const expires=Date.now()+3000;undoNotice.current=toast('已更新安排','success',{duration:3000,action:{label:'撤銷',run:()=>{if(Date.now()<expires)void moveTask(updated,{date:original.date,start:original.start},true)}}})}
        }
      }catch(e){if(mounted.current)toast((e as Error).message,'error');void refreshStudent().catch(()=>{})}
      finally{saving.current=false;if(mounted.current)setPendingMove(null)}
    };
    const drag=useCalendarDrag({scroll,disabled:!!pendingMove||!canAdvCalendar,validate:(task,to)=>calendarMoveIssue(currentDb.current.tasks.find(t=>t.id===task.id)??task,calendarOrigin(task),to,currentDb.current),move:(task,to)=>void moveTask(task,to)});
    const color = (t: Task) => t.kind === 'exam' ? '#b28a4c' : t.kind === 'review' ? '#73935e' : catalog.subjects.find(s => s.id === t.subjectId)?.color ?? '#7b9c6c';
    const monthStart = date.slice(0, 7) + '-01';
    const monthDays = Array.from({ length: 42 }, (_, i) => addDays(monthStart, i - dayOfWeek(monthStart)));
    return <div className="page-enter"><PageHeading eyebrow="MAKE ROOM FOR WHAT MATTERS" title={ui("把目標，放進每一天。")} description={ui("留一點時間學習，也留一點空間調整。")} action={<><Link className="btn secondary" to="/goals"><Icon name="target" size={16}/>{ui("目標與可用時間")}</Link><button className="btn primary" disabled={busy} onClick={() => void plan()}><Icon name="sparkles" size={16}/>{busy ? ui("正在整理…") : ui("生成溫習計劃")}{!canAiPlan && <span className="tier-inline-tag">Plus</span>}</button></>}/><CalendarTools date={date} onSelect={t => setTask({ ...t, date, start: db.profile.availability[dayOfWeek(date)], schedule: 'scheduled' })}/><div className="calendar-layout"><div className="card calendar-card"><div className="calendar-toolbar"><div className="calendar-heading"><button className="icon-btn" aria-label={ui("上一個時段")} onClick={() => shift(-1)}><Icon name="left" size={17}/></button><h2>{readableDate(date, { year: 'numeric', month: 'long' })}</h2><button className="icon-btn" aria-label={ui("下一個時段")} onClick={() => shift(1)}><Icon name="right" size={17}/></button><button className="btn secondary small-btn" onClick={() => setDate(db.profile.date)}>{realMode ? ui("今天") : ui("示範今天")}</button></div><div className="calendar-toolbar-right"><div className="segmented">{[['day', '日'], ['week', '週'], ['month', '月']].map(([id, label]) => <button key={id} className={view === id ? 'active' : ''} onClick={() => setView(id)}>{ui(label)}</button>)}</div><button className="btn secondary small-btn" onClick={() => setAdding(true)}><Icon name="plus" size={14}/>{ui("新增")}</button></div></div>
 {view === 'month' ? <><div className="month-weekdays">{Array.from({length:7},(_,i)=>weekday(i)).map(day => <span key={day}>{ui("星期{0}", [day])}</span>)}</div><div className="month-grid">{monthDays.map(day => <div className={`month-cell ${day.slice(0, 7) !== date.slice(0, 7) ? 'outside' : ''} ${day === db.profile.date ? 'today' : ''}`} key={day} data-calendar-date={day} data-calendar-mode="month" data-drop-active={drag.drag?.month&&drag.drag.slot?.date===day||undefined}><strong onClick={() => { setDate(day); setView('day'); }}>{Number(day.slice(-2))}</strong>{scheduled.filter(t => t.date === day && t.status !== 'skipped').slice(0, 3).map(t => <button key={t.id} className={`month-task ${t.kind === 'exam' ? 'exam' : ''}`} title={ui("{0}\n{1} · {2} 分鐘",[ui(t.title),t.start,t.minutes])} disabled={!!pendingMove} data-task-id={t.id} data-movable={canDragTask(t)} onPointerDown={e=>drag.pointerDown(e,t)} onTouchStart={e=>drag.touchStart(e,t)} onContextMenu={e=>{if(canDragTask(t))e.preventDefault()}} onClick={()=>{if(!drag.ignoreClick())setTask(t)}}>{t.start} {ui(t.title)}</button>)}{scheduled.filter(t => t.date === day && t.status !== 'skipped').length > 3 && <button className="month-more" onClick={() => { setDate(day); setView('day'); }}>{ui("查看全部")}</button>}</div>)}</div></> : <><div className="calendar-header-clip" ref={headerScroll}><div className={`calendar-week-header ${view === 'day' ? 'single' : ''}`}><div />{days.map(day => <div className={day === db.profile.date ? 'is-today' : ''} key={day}><span>{ui("星期{0}", [weekday(dayOfWeek(day))])}</span><strong onClick={() => setDate(day)}>{Number(day.slice(-2))}</strong></div>)}</div></div><div className="calendar-scroll" ref={scroll} onScroll={e => { if (headerScroll.current)
        headerScroll.current.scrollLeft = e.currentTarget.scrollLeft; }}><div className={`calendar-time-grid ${view === 'day' ? 'single' : ''}`}><div className="time-column">{Array.from({ length: 24 }, (_, i) => <span className="time-label" key={i} style={{ top: i * 64 }}>{i.toString().padStart(2, '0')}:00</span>)}</div>{days.map(day => <div className={`day-column ${day === db.profile.date ? 'today' : ''}`} key={day} data-calendar-date={day} data-calendar-mode="time">{scheduled.filter(t => t.date === day && t.status !== 'skipped').map(t => <button key={t.id} className={`calendar-event ${t.status === 'done' ? 'done' : ''} ${t.kind === 'exam' ? 'exam' : ''} ${t.minutes<45?'compact':''} ${drag.drag?.task.id===t.id?'drag-source':''}`} style={{ top: timeMinutes(t.start) / 60 * 64, height: Math.max(7, t.minutes / 60 * 64 - 2), '--event-color': color(t), '--event-bg': `color-mix(in srgb, ${color(t)} 11%, white)` } as React.CSSProperties} title={ui("{0}\n{1} · {2} 分鐘\n{3}", [ui(t.title), t.start, t.minutes, ui(t.reason)])} disabled={!!pendingMove} data-task-id={t.id} data-movable={canDragTask(t)} onPointerDown={e=>drag.pointerDown(e,t)} onTouchStart={e=>drag.touchStart(e,t)} onContextMenu={e=>{if(canDragTask(t))e.preventDefault()}} onClick={()=>{if(!drag.ignoreClick())setTask(t)}}><strong>{ui(t.title)}</strong>{t.minutes >= 45 && <small>{ui("{0} · {1} 分鐘", [t.start, t.minutes])}</small>}{t.locked && <span className="event-check"><Icon name="lock" size={9}/></span>}{t.status === 'done' && <span className="event-check"><Icon name="check" size={10}/></span>}</button>)}{drag.drag?.slot?.date===day&&!drag.drag.month&&<div aria-hidden="true" className={`calendar-drop-preview ${drag.drag.issue?'invalid':''}`} style={{top:timeMinutes(drag.drag.slot.start)/60*64,height:Math.max(24,drag.drag.task.minutes/60*64-2)}}><strong>{drag.drag.slot.start}–{minutesTime(timeMinutes(drag.drag.slot.start)+drag.drag.task.minutes)}</strong></div>}</div>)}</div></div></>}
 <div className="calendar-toolbar"><div className="calendar-legend">{[['#b98a50', '中文'], ['#6d91ba', '英文'], ['#9b85b5', '數學'], ['#6f9d87', '化學'], ['#809c63', '每日溫習']].map(([c, label]) => <span key={label}><i className="legend-dot" style={{ background: c }}/>{ui(label)}</span>)}</div><span className="small muted">{canAdvCalendar ? ui("拖動調整安排 · 觸屏長按後移動") : <>{ui("免費版支援檢視與手動新增任務；拖動改期與休息日保護需 Plus。")} <Link to="/billing" className="text-link">{ui("升級至 {0}", ['Plus'])}</Link></>}</span></div></div><aside className="calendar-sidebar"><section className="card"><h3>{ui("{0} · 我的安排", [readableDate(date)])}</h3><div className="row-between"><span className="small muted">{ui("已安排 {0} / {1} 分鐘", [todayMinutes, capacity])}</span><Badge tone={todayMinutes > capacity ? 'red' : 'green'}>{capacity - todayMinutes >= 0 ? ui("餘 {0} 分鐘", [capacity - todayMinutes]) : ui("超出預算")}</Badge></div><Progress value={capacity ? todayMinutes / capacity * 100 : 0}/>{todayTasks.length ? todayTasks.map(t => <button className="agenda-item" key={t.id} style={{ background: 'none', borderRight: 0, borderLeft: 0, borderTop: 0, width: '100%', textAlign: 'left' }} onClick={() => setTask(t)}><span>{t.start || ui("待安排")}</span><div><strong>{ui(t.title)}</strong><small>{ui("{0} 分鐘 · {1}", [t.minutes, t.status === 'done' ? ui("已完成") : ui("待完成")])}</small></div></button>) : <div className="compact-empty"><p>{ui("這一天還有空間，慢慢排好就可以。")}</p></div>}</section><section className="card"><h3>{ui("把目標放遠一點")}</h3>{(db.weeks.length ? db.weeks : realMode ? [] : [{ week: 3, title: '鞏固概念與基本題型', minutes: 600, subjects: [] }, { week: 4, title: '結合不同知識點解題', minutes: 600, subjects: [] }]).slice(0, 4).map(w => <div className="week-goal" key={w.week}><strong>{ui("第 {0} 週 · {1}", [w.week, systemLabel(w.title)])}</strong><small>{ui("{0} 分鐘／週 · 依可用時間安排", [w.minutes])}</small></div>)}<p className="small muted">{realMode ? ui("待單元診斷與復測提供足夠依據後，再確認遠期里程碑；未分配的時間保持彈性。") : ui("近期排到時間段，遠期按週訂方向。複測後再預覽調整。")}</p></section><section className="card"><h3>{ui("考期資料")}</h3><Badge tone="amber">{realMode ? ui("2028 官方考期尚待核實") : ui("2028 考期為示例")}</Badge><p className="small muted" style={{ marginTop: 10 }}>{realMode ? ui("目前沒有加入演示考期。取得可核實的官方時間表後再更新。") : ui("日曆中的考試日期僅用來展示流程；尚未取得完整官方時間表。")}</p><button className="text-link" style={{ marginTop: 10 }} onClick={() => { setDate('2028-04-06'); setView('month'); }}>{realMode ? ui("查看目標考試月份") : ui("查看示例考期")}<Icon name="arrow" size={14}/></button></section></aside></div>{drag.drag&&<div className={`calendar-drag-label ${drag.drag.issue?'invalid':''}`} role="status" style={{left:Math.min(drag.drag.x+14,window.innerWidth-235),top:Math.max(8,Math.min(drag.drag.y+18,window.innerHeight-72))}}>{drag.drag.slot?<><strong>{drag.drag.slot.date} · {drag.drag.slot.start}</strong><span>{drag.drag.issue?ui(drag.drag.issue):ui("放開以更新安排")}</span></>:ui("拖到想安排的日期或時間")}</div>}{(task || adding) && <TaskEditor task={task} date={date} onClose={() => { setTask(null); setAdding(false); }}/>}
 {preview && <Modal title={ui("你的溫習計劃，先看看再出發")} subtitle={ui("兩週安排與周里程碑；依目標、技能及可用時間預覽。")} wide onClose={() => setPreview(null)}><div className="plan-preview-header"><strong>{ui("{0} 項任務 · {1} 分鐘", [preview.tasks.length, preview.tasks.reduce((s, t) => s + t.minutes, 0)])}</strong><p>{ui("先保留每日回顧，再按目標課程、弱項和可用時間放入日曆。")}</p></div>{preview.allocations.map(a => <div className="plan-allocation" key={a.subjectId}><SubjectIcon id={a.subjectId}/><div><h3>{catalog.subjects.find(s => s.id === a.subjectId)?.name}</h3><p>{a.reason}</p></div><strong>{ui("{0} 分鐘", [a.minutes])}</strong></div>)}<h3 style={{ margin: '23px 0 10px' }}>{ui("先看看第一天")}</h3>{preview.tasks.filter(t => t.date === db.profile.date).map(t => <div className="plan-task-preview" key={t.id}><span>{t.start}</span><strong>{ui(t.title)}</strong><small>{ui("{0} 分鐘", [t.minutes])}</small></div>)}{preview.unscheduled.length > 0 && <div className="info-callout amber"><Icon name="alert"/><div><strong>{ui("有 {0} 項尚未排入", [preview.unscheduled.length])}</strong>{preview.unscheduled.map(t => <p key={t.id}>{ui(t.title)} · {ui(t.reason)}</p>)}</div></div>}<div className="modal-actions"><button className="btn secondary" onClick={() => setPreview(null)}>{ui("再調整目標")}</button><button className="btn primary" disabled={busy} onClick={() => void apply()}><Icon name="check"/>{busy ? ui("加入中…") : ui("加入日曆")}</button></div></Modal>}</div>;
}
function TaskEditor({ task, date, onClose }: {
    task: Task | null;
    date: string;
    onClose: () => void;
}) {
    useInterfaceLanguage();
    const { db, catalog, mutate, toast } = useApp();
    const [title, setTitle] = useState(task?.title ?? '');
    const [taskDate, setDate] = useState(task?.date ?? date);
    const [start, setStart] = useState(task?.start ?? db.profile.availability[dayOfWeek(date)]);
    const [minutes, setMinutes] = useState(task?.minutes ?? 30);
    const [subject, setSubject] = useState(task?.subjectId ?? 'maths');
    const [kind, setKind] = useState(task?.kind ?? 'study');
    const [floating, setFloating] = useState(task?.schedule === 'floating');
    const [locked, setLocked] = useState(task?.locked ?? false);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const navigate = useNavigate();
    const exam = task?.kind === 'exam';
    const save = async () => { setBusy(true); setError(''); try {
        if (!title.trim())
            throw new Error('請先填寫任務名稱');
        await mutate(task ? `/tasks/${task.id}` : '/tasks', task ? 'PATCH' : 'POST', { title, date: taskDate, start: floating ? '' : start, schedule: floating ? 'floating' : 'scheduled', minutes, subjectId: subject, kind, locked });
        toast('日曆已更新');
        onClose();
    }
    catch (e) {
        setError((e as Error).message);
    }
    finally {
        setBusy(false);
    } };
    return <Modal title={exam ? ui("考試事件") : task ? ui("調整這一小步") : ui("為自己留一點學習時間")} onClose={onClose}>{exam ? <><Badge tone="amber">{ui("示例日期 · 非官方考期")}</Badge><h3 style={{ marginTop: 17 }}>{task.title}</h3><p className="task-detail-meta">{ui("{0} · {1} · {2} 分鐘", [readableDate(task.date, { year: 'numeric', month: 'long', day: 'numeric' }), task.start, task.minutes])}</p><div className="info-callout amber"><Icon name="alert"/><p>{ui(task.reason)}</p></div><a className="btn secondary" href={task.sourceUrl} target="_blank" rel="noreferrer">{ui("查看考評局資料")}<Icon name="external" size={15}/></a></> : <><div className="form-grid"><label className="field full"><span><input type="checkbox" checked={floating} onChange={e => setFloating(e.target.checked)}/>{ui("先放清單，稍後安排時段")}</span></label><label className="field full"><span>{ui("任務名稱")}</span><input value={title} onChange={e => setTitle(e.target.value)} placeholder={ui("今天想釐清甚麼？")}/></label><label className="field"><span>{ui("日期")}</span><input type="date" value={taskDate} onChange={e => setDate(e.target.value)}/></label><label className="field"><span>{ui("開始時間")}</span><input type="time" disabled={floating} value={start} onChange={e => setStart(e.target.value)}/></label><label className="field"><span>{ui("用時（分鐘）")}</span><input type="number" min={1} max={480} value={minutes} onChange={e => setMinutes(Number(e.target.value))}/></label><label className="field"><span>{ui("學科")}</span><select value={subject} onChange={e => setSubject(e.target.value)}><option value="all">{ui("每日綜合溫習")}</option>{catalog.subjects.filter(s => db.profile.subjects.includes(s.id)).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label><label className="field"><span>{ui("任務類型")}</span><select value={kind} onChange={e => setKind(e.target.value as any)}><option value="study">{ui("學習與整理")}</option><option value="practice">{ui("練習與測驗")}</option><option value="review">{ui("每日溫習")}</option></select></label><label className="field" style={{ justifyContent: 'center' }}><span style={{ display: 'flex', alignItems: 'center', gap: 9 }}><input type="checkbox" checked={locked} onChange={e => setLocked(e.target.checked)}/>{ui("鎖定，重排時保留")}</span></label></div>{task?.reason && <div className="info-callout"><Icon name="bulb"/><p>{ui(task.reason)}</p></div>}{error && <p role="alert" style={{ color: '#b46e57', fontSize: 12, marginTop: 15 }}>{ui(error)}</p>}{task && <div className="result-actions"><button className="btn secondary" onClick={() => void mutate(`/tasks/${task.id}`, 'PATCH', { status: task.status === 'done' ? 'pending' : 'done' }).then(() => { toast(task.status === 'done' ? '已恢復為待完成' : '已記錄完成'); onClose(); }).catch(() => { })}><Icon name="checkCircle"/>{task.status === 'done' ? ui("恢復任務") : ui("標示完成")}</button><button className="btn ghost" onClick={() => void mutate(`/tasks/${task.id}`, 'PATCH', { status: 'skipped' }).then(() => { toast('已略過，紀錄仍保留'); onClose(); }).catch(() => { })}>{ui("略過這一次")}</button><button className="btn ghost" onClick={() => { onClose(); navigate(task.kind === 'review' ? '/review' : task.skillId?.startsWith('quadratic-')?'/studio?skill='+encodeURIComponent(task.skillId): `/subjects/${task.subjectId}?topic=${task.topicId ?? ''}`); }}>{ui("前往學習")}<Icon name="arrow" size={15}/></button></div>}<div className="modal-actions"><button className="btn secondary" onClick={onClose}>{ui("取消")}</button><button className="btn primary" disabled={busy} onClick={() => void save()}>{busy ? ui("儲存中…") : ui("儲存安排")}</button></div></>}</Modal>;
}
