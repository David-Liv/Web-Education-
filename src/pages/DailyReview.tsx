import { copyText } from '../platform/environment';
import {SkillPractice} from '../LearningPractice';
import { ui, useInterfaceLanguage, readableDate } from "../i18n";
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useApp } from '../state';
import { clock, useFocus } from '../focus';
import { api, getDailyReview } from '../api/client';
import { StudyReportButton } from './StudyWidgets';
import { addDays, mastery} from '../domain';
import { Badge, Empty, Icon, MediaInput, AttachmentPreview, Modal, NetworkError, PageHeading, Progress, SectionTitle, Skeleton, SubjectIcon, Tabs } from '../components';
import { emitMascotReaction } from '../mascot-events';
import type { IconName } from '../components';
import type { Attachment, DailyReview, Note, PublicQuestion, Quiz } from '../types';
const tools: {
    id: string;
    title: string;
    description: string;
    icon: IconName;
    meta: string;
}[] = [
    { id: 'summary', title: '重點摘要', description: '把概念、公式和常見錯誤，整理成一頁重點。', icon: 'file', meta: '精簡 / 詳細' },
    { id: 'cards', title: '主動回憶卡', description: '先回想，再翻面。用自己的話，檢查是否真的記得。', icon: 'layers', meta: '先想一想，再看答案' },
    { id: 'quiz', title: '每日小測', description: '三至五道原創題，看看哪些概念已經留在腦海。', icon: 'quiz', meta: '短練習 · 即時解析' },
    { id: 'wrong', title: '錯題再練', description: '找回昨天卡住的地方，理解原因後再試一次。', icon: 'reset', meta: '從錯誤中找線索' },
    { id: 'drills', title: '學科小練習', description: '古文、詞彙、公式與化學方程式，逐項鞏固。', icon: 'book', meta: '四科專項' },
    { id: 'teach', title: '講給 AI 聽', description: '能說清楚，就是理解的開始。試試解釋一個概念。', icon: 'mic', meta: '文字 / 口語 · 示範回饋' },
    { id: 'notes', title: '我的溫習筆記', description: '留下自己的例子、發現與仍然想問的問題。', icon: 'pencil', meta: '編輯、收藏與搜尋' },
    { id: 'focus', title: '專注溫習', description: '一次只做一小步，給自己一段不被打擾的時間。', icon: 'clock', meta: '計時 · 暫停 · 繼續' },
    { id: 'wrap', title: '晚間收尾', description: '回想今天學到了甚麼，把未解的疑問留給明天。', icon: 'sun', meta: '一分鐘回顧' },
    { id: 'report', title: '我的溫習報告', description: '看看完成了哪些回顧，哪些知識點值得再照顧。', icon: 'trend', meta: '有來源的進步紀錄' },
];
export function DailyReviewPage() {
    useInterfaceLanguage();
    const { db, catalog, mutate, toast } = useApp();
    const navigate = useNavigate();
    const [data, setData] = useState<DailyReview>();
    const [error, setError] = useState('');
    const [tab, setTab] = useState('all');
    const [tool, setTool] = useState<string | null>(null);
    const [focusId, setFocusId] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [cardIndex, setCardIndex] = useState(0);
    const [flipped, setFlipped] = useState(false);
    const [detail, setDetail] = useState(false);
    const [noteTitle, setNoteTitle] = useState('');
    const [noteBody, setNoteBody] = useState('');
    const [noteId, setNoteId] = useState<string>();
    const [notesQuery, setNotesQuery] = useState('');
    const [teachText, setTeachText] = useState('');
    const [feedback, setFeedback] = useState(false);
    const [attachments, setAttachments] = useState<Attachment[]>([]);
    const focus = useFocus();
    const [wrap, setWrap] = useState('');
    const load = useCallback(async () => { setError(''); try {
        setData(await getDailyReview());
    }
    catch (e) {
        setError((e as Error).message);
    } }, []);
    useEffect(() => { void load(); }, [db, load]);
    const open = (id: string, reviewId?: string) => { setFocusId(reviewId ?? null); setTool(id); setCardIndex(0); setFlipped(false); setFeedback(false); if (id === 'notes') {
        setNoteId(undefined);
        setNoteTitle('');
        setNoteBody('');
    } };
    const close = () => { setTool(null); };
    const allItems = (data?.items ?? []).map(item => {
        const displayTopic=catalog.topics.find(t=>t.id===item.topicId);
        return {...item,topic:displayTopic?{...item.topic,name:displayTopic.name,module:displayTopic.module,unit:displayTopic.unit,papers:displayTopic.papers}:item.topic};
    });
    const pending = allItems.filter(i => i.lastReviewed !== db.profile.date);
    const scoped = focusId ? allItems.filter(i => i.id === focusId) : pending.length ? pending.slice(0, Math.max(1, Math.floor((data?.budget ?? 15) / 5))) : allItems.slice(0, 3);
    const unique = Array.from(new Map(scoped.map(i => [i.topicId, i])).values());
    const cards = unique.flatMap(item => item.topic.summary.map((answer, i) => ({ reviewId: item.id, topic: item.topic, question: i === 0 ? ui('用一句話解釋：{0}',[item.topic.name]) : i === 1 ? ui('關於「{0}」，這一點你還記得嗎？',[item.topic.name]) : ui('「{0}」最值得留意甚麼？',[item.topic.name]), answer })));
    const card = cards[cardIndex % Math.max(1, cards.length)];
    const beginQuiz = async (topicIds?: string[], subjectId?: string) => { setBusy(true); try {
        const ids = topicIds ?? unique.map(i => i.topicId);
        const u = db.studio?.units.find(u => (!subjectId || u.subjectId === subjectId) && (!ids.length || ids.includes(u.topicId)));
        if (u) {
            const q = await mutate('/studio/quizzes', 'POST', { subjectId: u.subjectId, count: 3, purpose: 'assessment', source: 'fixed', requestId: crypto.randomUUID() });
            navigate(`/studio?quiz=${q.id}`);
            return;
        }
        const options = await api<{
            topicId: string;
            kind: string;
        }[]>(`/question-options${subjectId ? '?subjectId=' + subjectId : ''}`);
        const count = options.filter(q => (!ids.length || ids.includes(q.topicId)) && q.kind === 'choice').length;
        if (!count)
            throw new Error('這個知識點暫未有選擇題示例，可先使用回憶卡或學習總結。');
        const result = await mutate<{
            quiz: Quiz;
            questions: PublicQuestion[];
        }>('/quizzes', 'POST', { subjectId, topicIds: ids, questionKind: 'choice', count: Math.min(5, count), kind: 'review', reviewIds: scoped.filter(i => !topicIds || topicIds.includes(i.topicId)).map(i => i.id), durationMinutes: 8 });
        navigate(`/quizzes/${result.quiz.id}`);
    }
    catch (e) {
        toast((e as Error).message, 'error');
    }
    finally {
        setBusy(false);
    } };
    const finish = async (ids: string[]) => { setBusy(true); try {
        for (const id of [...new Set(ids)])
            await mutate(`/review-items/${id}/complete`);
        await load();
        emitMascotReaction({ mood: 'celebrate', messageKey: '又鞏固了一個知識點，繼續保持！', durationMs: 4200, priority: 2 });
        toast('已記錄這次回顧，下一次複習也排好了');
    }
    catch { }
    finally {
        setBusy(false);
    } };
    const saveNote = async () => { try {
        await mutate('/notes', 'POST', { id: noteId, title: noteTitle || '我的溫習重點', body: noteBody, topicId: unique[0]?.topicId });
        toast('已保存你的溫習筆記');
    }
    catch { } };
    const summaryText = unique.map(i => `${i.topic.name}\n${i.topic.summary.map(s => '• ' + s).join('\n')}`).join('\n\n');
    if (error)
        return <NetworkError error={error} retry={() => void load()}/>;
    if (!data)
        return <Skeleton rows={4}/>;
    const filtered = allItems.filter(i => tab === 'all' ? true : tab === 'completed' ? i.lastReviewed === db.profile.date : tab === 'due' ? ['due', 'overdue'].includes(i.group) : i.group === tab);
    const completed = allItems.filter(i => i.lastReviewed === db.profile.date).length;
    const recaps = (day: 'today' | 'yesterday') => Array.from(new Map((day === 'today' ? data.todayEvents : data.yesterdayEvents).map(e => [e.topicId, e])).values());
    return <div className="page-enter"><PageHeading title={ui("學過的，再留住一點。")} description={ui("把昨天的理解，變成今天可以用的知識。")} action={<><StudyReportButton /><Link className="btn secondary" to="/calendar"><Icon name="calendar" size={16}/>{ui("我的溫習日曆")}</Link></>}/><SkillPractice/><section className="review-banner"><div><div className="eyebrow">{ui("{0} · 每日溫習", [readableDate(db.profile.date)])}</div><h2>{pending.length ? ui("今天，和昨天的自己接上線。") : ui("今天的回顧，已經好好留下來。")}</h2><p>{ui("建議 {0} 分鐘 · {1} 個待回顧知識點 · 已包含在每日溫習預算", [data.budget, pending.length])}</p></div><div className="review-banner-actions"><div className="review-ring" style={{ '--pct': `${allItems.length ? completed / allItems.length * 100 : 0}%` } as React.CSSProperties}><div><strong>{completed}/{allItems.length}</strong><span>{ui("今天已回顧")}</span></div></div><button className="btn primary" disabled={!allItems.length} onClick={() => open('cards')}><Icon name="play" size={15}/>{ui("開始今日溫習")}</button></div></section><div className="review-layout"><div><Tabs value={tab} onChange={setTab} items={[{ id: 'all', label: '今日清單', count: allItems.length }, { id: 'yesterday', label: '昨日重溫', count: allItems.filter(i => i.group === 'yesterday').length }, { id: 'today', label: '今日鞏固', count: allItems.filter(i => i.group === 'today').length }, { id: 'due', label: '到期回顧' }, { id: 'completed', label: '已完成', count: completed }]}/><div className="review-task-card" style={{ marginTop: 17 }}>{filtered.map(item => <div className={`review-task ${item.lastReviewed === db.profile.date ? 'completed' : ''}`} key={item.id}><SubjectIcon id={item.topic.subjectId}/><div><h3>{item.topic.name}</h3><p>{ui(item.reason)}</p><div className="review-task-meta"><Badge tone={item.group === 'overdue' ? 'amber' : item.group === 'today' ? 'blue' : 'green'}>{item.lastReviewed === db.profile.date ? ui("已完成") : item.group === 'today' ? ui("今天學過") : item.group === 'yesterday' ? ui("昨天學過") : item.group === 'overdue' ? ui("稍早到期") : ui("間隔回顧")}</Badge><span>{ui("約 {0} 分鐘", [item.minutes])}</span>{item.confidence && <span>{ui("自評：{0}", [item.confidence])}</span>}</div></div><div className="review-task-actions"><button className="btn secondary" onClick={() => open('cards', item.id)}>{item.lastReviewed === db.profile.date ? ui("再看看") : ui("回想一下")}</button><button className="icon-btn" aria-label={ui("延後 {0}", [item.topic.name])} title={ui("延後至明天")} onClick={() => void mutate(`/review-items/${item.id}`, 'PATCH', { postpone: true }).then(() => toast('已留到明天，今天先做好其他項目')).catch(() => { })}><Icon name="more" size={17}/></button></div></div>)}{!filtered.length && <Empty icon="leaf" title={allItems.length ? ui("這個分類暫時沒有項目") : ui("先學一點，再回來鞏固。")} description={ui("完成一課、提交測驗，或把聊天重點加入溫習，就會在這裡出現。")} action={<Link className="btn primary" to="/subjects">{ui("找一個學習起點")}<Icon name="arrow" size={16}/></Link>}/>}</div></div><aside className="review-sidebar">{(['yesterday', 'today'] as const).map(day => <section className="card" key={day}><h3>{day === 'yesterday' ? ui("昨天，你留下了這些理解") : ui("今天，已經累積的小發現")}</h3>{recaps(day).slice(0, 4).map(e => <Link className="learning-recap" to={e.sourceUrl} key={e.id}><SubjectIcon id={catalog.topics.find(t => t.id === e.topicId)?.subjectId ?? 'all'} size="sm"/><div><strong>{ui(e.title)}</strong><small>{ui("{0} 分鐘 · 查看學習來源", [e.minutes])}</small></div></Link>)}{!recaps(day).length && <p className="small muted">{ui("這一天尚未有已完成的學習紀錄。")}</p>}</section>)}</aside></div><SectionTitle title={ui("用不同的方法，讓理解留下來")}><span className="small muted">{ui("按自己的需要，選一個工具就好")}</span></SectionTitle><div className="review-tools-grid">{tools.map(t => <button className="review-tool" key={t.id} onClick={() => t.id === 'quiz' ? void beginQuiz() : t.id === 'wrong' ? navigate('/mistakes') : open(t.id)} disabled={t.id === 'quiz' && busy}><div className="review-tool-head"><span><Icon name={t.icon} size={18}/></span><h3>{ui(t.title)}</h3></div><p>{ui(t.description)}</p><div className="review-tool-footer"><span>{ui(t.meta)}</span><Icon name="arrow" size={13}/></div></button>)}</div>
 {tool && <Modal title={tools.find(t => t.id === tool)?.title ?? ui("每日溫習")} subtitle={unique.length ? ui("{0} 個學過的知識點 · 與你的學習來源相連", [unique.length]) : ui("從自己的學習紀錄開始")} onClose={close} wide={['summary', 'notes', 'report'].includes(tool)}>
 {tool === 'summary' && <>{unique.length ? <><div className="row-between" style={{ marginBottom: 18 }}><Badge tone="green">{ui("按已學單元整理 · 摘要示例")}</Badge><div className="segmented"><button className={!detail ? 'active' : ''} onClick={() => setDetail(false)}>{ui("精簡")}</button><button className={detail ? 'active' : ''} onClick={() => setDetail(true)}>{ui("詳細")}</button></div></div><div className="summary-list">{unique.map(i => <section className="summary-item" key={i.id}><div className="row-between"><h3>{i.topic.name}</h3><SubjectIcon id={i.topic.subjectId} size="sm"/></div><ul>{i.topic.summary.slice(0, detail ? undefined : 1).map(s => <li key={s}>{s}</li>)}</ul>{detail && i.topic.misconception && <div className="info-callout amber"><Icon name="alert"/><p>{i.topic.misconception}</p></div>}<div className="source-chips">{db.events.filter(e => i.sourceIds.includes(e.id)).slice(-2).map(e => <Link key={e.id} to={e.sourceUrl} onClick={close}><Icon name="book" size={10}/>{ui(e.title)}</Link>)}</div></section>)}</div><div className="modal-actions"><button className="btn secondary" onClick={() => void copyText(summaryText).then(ok => ok ? toast('已複製重點') : toast('瀏覽器未允許複製，可直接選取文字', 'error'))}><Icon name="copy" size={15}/>{ui("複製重點")}</button><button className="btn primary" onClick={() => { setNoteTitle(`${readableDate(db.profile.date)} 溫習重點`); setNoteBody(summaryText); setNoteId(undefined); setTool('notes'); }}>{ui("整理成我的筆記")}<Icon name="arrow" size={15}/></button></div></> : <Empty title={ui("還沒有學過的內容")} description={ui("先完成一個單元，再回來整理重點。")}/>}</>}
 {tool === 'cards' && <>{card ? <><div className="row-between" style={{ marginBottom: 14 }}><Badge>{card.topic.name}</Badge><span className="small muted">{ui("先自己想，再翻面核對")}</span></div><button className="flashcard" style={{ width: '100%' }} onClick={() => setFlipped(!flipped)} aria-label={flipped ? ui("查看問題") : ui("翻面查看重點")}><span className="eyebrow">{flipped ? ui("回想後，再核對") : ui("主動回想")}</span><h3>{flipped ? card.answer : card.question}</h3><small>{flipped ? ui("按一下，返回問題") : ui("點擊翻面，看看重點")}</small></button><div className="flashcard-controls"><button className="icon-btn" aria-label={ui("上一張回憶卡")} onClick={() => { setCardIndex(Math.max(0, cardIndex - 1)); setFlipped(false); }}><Icon name="left"/></button><span>{cardIndex % cards.length + 1} / {cards.length}</span><button className="icon-btn" aria-label={ui("下一張回憶卡")} onClick={() => { setCardIndex((cardIndex + 1) % cards.length); setFlipped(false); }}><Icon name="right"/></button></div>{flipped && <><p className="small muted" style={{ textAlign: 'center' }}>{ui("此刻的理解怎樣？自評會獨立記錄。")}</p><div className="confidence-row">{(['不懂', '模糊', '熟悉'] as const).map((confidence, i) => <button className={`btn ${i === 2 ? 'primary' : 'secondary'}`} key={confidence} onClick={() => void mutate(`/review-items/${card.reviewId}`, 'PATCH', { confidence }).then(() => { toast(`已記錄「${confidence}」，不會直接改動練習成績`); setCardIndex((cardIndex + 1) % cards.length); setFlipped(false); }).catch(() => { })}>{ui(confidence)}</button>)}</div></>}<div className="modal-actions"><button className="btn ghost" onClick={() => { close(); navigate(`/learn?topicId=${card.topic.id}`); }}>{ui("我仍然不明白")}<Icon name="chat" size={16}/></button><button className="btn primary" disabled={busy} onClick={() => void finish([card.reviewId])}>{busy ? ui("記錄中…") : ui("完成這個知識點")}</button></div></> : <Empty title={ui("這裡會放你的回憶卡")} description={ui("先完成一個學習單元，系統就會根據內容準備卡片。")}/>}</>}
 {tool === 'drills' && <div className="subject-drills">{[['chi', '古文與閱讀', 'chi-classic-9'], ['eng', '語境詞義與搭配', 'eng-vocab'], ['maths', '公式與解題步驟', 'maths-quadratic'], ['chem', '酸鹼與實驗判斷', 'chem-acids']].map(([id, label, topicId]) => <button key={id} className="drill-card" disabled={busy} onClick={() => void beginQuiz([topicId], id)}><SubjectIcon id={id}/><div><h3>{ui(label)}</h3><p>{ui("短題練習 · 做完再看解析")}</p></div></button>)}</div>}
 {tool === 'teach' && <><div className="info-callout"><Icon name="bulb"/><p>{ui("試著向一位同學解釋「{0}」。可以先講核心，再舉例子。評價目前為示範。", [unique[0]?.topic.name ?? ui("一個剛學過的概念")])}</p></div><textarea className="question-answer-input" value={teachText} onChange={e => setTeachText(e.target.value)} placeholder={ui("用自己的話說說看……")}/><MediaInput onAttached={a => setAttachments(old => [...old, a])}/><div>{attachments.map(a => <AttachmentPreview key={a.id} attachment={a} onRemove={() => setAttachments(old => old.filter(x => x.id !== a.id))}/>)}</div><div className="modal-actions"><button className="btn primary" disabled={!teachText.trim() && !attachments.length} onClick={() => setFeedback(true)}>{ui("看看示範回饋")}<Icon name="arrow" size={15}/></button></div>{feedback && <div className="summary-item" style={{ marginTop: 20 }}><Badge tone="amber">{ui("模擬回饋 · 尚未分析文字或錄音")}</Badge><h3 style={{ marginTop: 14 }}>{ui("核對你的解釋是否有這三部分")}</h3><ul><li>{ui("一句清楚的核心概念")}</li><li>{ui("一個相關例子或計算步驟")}</li><li>{ui("指出一個常見混淆")}</li></ul><p className="small muted">{ui("你可以對照剛才的回答，自行補充其中一點。")}</p></div>}</>}
 {tool === 'notes' && <><div className="form-grid"><label className="field full"><span>{ui("筆記標題")}</span><input value={noteTitle} onChange={e => setNoteTitle(e.target.value)} placeholder={ui("給這個小發現一個名字")}/></label><label className="field full"><span>{ui("用自己的話留下來")}</span><textarea rows={5} value={noteBody} onChange={e => setNoteBody(e.target.value)} placeholder={ui("我理解到……我的例子是……還想問的是……")}/></label></div><div className="modal-actions"><button className="btn ghost" onClick={() => { setNoteId(undefined); setNoteTitle(''); setNoteBody(''); }}>{ui("新增另一則")}</button><button className="btn primary" onClick={() => void saveNote()}><Icon name="check" size={16}/>{ui("儲存筆記")}</button></div><SectionTitle title={ui("已保存的發現")}/><input className="question-answer-input" style={{ margin: '0 0 15px' }} value={notesQuery} onChange={e => setNotesQuery(e.target.value)} placeholder={ui("搜尋筆記")} aria-label={ui("搜尋筆記")}/><div className="notes-list">{db.notes.filter(n => `${n.title}${n.body}`.includes(notesQuery)).map(n => <section className="note-item" key={n.id}><div className="row-between"><h3>{n.title}</h3><div><button className="icon-btn" aria-label={ui("編輯 {0}", [n.title])} onClick={() => { setNoteId(n.id); setNoteTitle(n.title); setNoteBody(n.body); }}><Icon name="pencil" size={14}/></button><button className="icon-btn" aria-label={ui("刪除 {0}", [n.title])} onClick={() => void mutate(`/notes/${n.id}`, 'DELETE').then(() => toast('已移除這則筆記')).catch(() => { })}><Icon name="trash" size={14}/></button></div></div><p>{n.body}</p><small>{n.date}</small></section>)}</div>{!db.notes.length && <p className="small muted">{ui("第一則筆記，從今天的一個小發現開始。")}</p>}</>}
 {tool === 'focus' && <><p className="small muted" style={{ textAlign: 'center' }}>{ui("一次只專注一小段，完成後再休息。")}</p><div className="focus-clock" aria-live="off">{clock(focus.session ? focus.remaining : data.budget * 60)}</div><div className="focus-tools">{focus.session ? <><button className="btn primary" onClick={focus.running ? focus.pause : focus.resume}><Icon name={focus.running ? 'pause' : 'play'}/>{focus.running ? ui("暫停") : ui("繼續專注")}</button><button className="btn secondary" onClick={() => { if (focus.isOpenActive) { close(); focus.openCancelConfirm(); } else { focus.stop(); } }}><Icon name="x"/>{focus.isOpenActive ? ui("取消專注") : ui("結束專注")}</button></> : <><button className="btn primary" onClick={() => { focus.start(data.budget, '每日溫習'); close(); }}><Icon name="play"/>{ui("開始專注")}</button><button className="btn secondary" onClick={() => { close(); focus.openLauncher(); }}><Icon name="maximize" size={16}/>{ui("開啟自由專注")}</button></>}</div>{unique.slice(0, 4).map(i => <div className="plan-allocation" key={i.id}><SubjectIcon id={i.topic.subjectId}/><div><h3>{i.topic.name}</h3><p>{i.lastReviewed === db.profile.date ? ui("已完成回顧") : ui(i.reason)}</p></div><button className="icon-btn" aria-label={ui("完成回顧 {0}", [i.topic.name])} onClick={() => void finish([i.id])}><Icon name={i.lastReviewed === db.profile.date ? 'checkCircle' : 'check'} size={19}/></button></div>)}</>}
 {tool === 'wrap' && <><h3>{ui("今天，你想把哪個發現帶到明天？")}</h3><p className="small muted" style={{ marginTop: 9 }}>{ui("可以記下已弄懂的事，也可以誠實留下仍然不清楚的問題。")}</p><textarea className="question-answer-input" rows={5} value={wrap} onChange={e => setWrap(e.target.value)} placeholder={ui("今天我弄懂了……但我還想再看看……")}/><div className="info-callout"><Icon name="sun"/><p>{ui("你的紀錄會保存在溫習筆記。未完成項目繼續留在清單，明天可依可用時間安排。")}</p></div><div className="modal-actions"><button className="btn primary" disabled={!wrap.trim()} onClick={() => void mutate('/notes', 'POST', { title: `${readableDate(db.profile.date)} · 晚間收尾`, body: wrap }).then(() => { toast('今天的小發現已留下來'); close(); }).catch(() => { })}>{ui("保存今天的收尾")}<Icon name="check" size={16}/></button></div></>}
 {tool === 'report' && <><div className="report-numbers"><div><strong>{data.session?.completedIds.length ?? 0}</strong><span>{ui("今天回顧的知識點")}</span></div><div><strong>{db.reviewSessions.length}</strong><span>{ui("有複習紀錄的日子")}</span></div><div><strong>{db.notes.length}</strong><span>{ui("自己的溫習筆記")}</span></div></div>{catalog.topics.filter(t => db.evidence.some(e => e.topicId === t.id)).map(t => { const m = mastery(t.id, db.evidence); return <div className="report-topic" key={t.id}><div><strong>{t.name}</strong><small>{ui("{0} 道獨立題目 · {1}", [m.count, ui(m.label)])}</small></div><Progress value={m.score ?? 0}/><strong>{m.score}%</strong></div>; })}<div className="info-callout"><Icon name="bulb"/><p>{ui("翻卡和閱讀總結代表完成回顧；獨立作答才累積練習證據。兩種進步，都值得分開看清楚。")}</p></div></>}
 </Modal>}</div>;
}
