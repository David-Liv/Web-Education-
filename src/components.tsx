import { startAudioRecording, type AudioRecordingSession } from './platform/audio-recorder';
import { ui, useInterfaceLanguage } from "./i18n";
import { lazy, Suspense, useEffect, useId, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, Bot, CalendarDays, LayoutDashboard, Repeat2, MessageSquareText, MessagesSquare, ThumbsUp, Share2, ShieldAlert, BarChart3, ImagePlus, CornerDownRight, ClipboardCheck, FolderOpen, GraduationCap, Settings, Search, Bell, ChevronDown, ChevronLeft, ChevronRight, ArrowUpRight, ArrowRight, Plus, Check, CheckCircle2, X, Clock, Flame, TrendingUp, Target, MoreHorizontal, Play, Pause, Bookmark, ExternalLink, Filter, SlidersHorizontal, Upload, Mic, Send, Square, RotateCcw, Pin, Lock, AlertCircle, Lightbulb, Leaf, Sparkles, Menu, Layers, FileText, Headphones, Trash2, Pencil, GripVertical, FlaskConical, Calculator, Languages, Compass, Sun, Star, HelpCircle, ListChecks, Flag, CircleHelp, ArrowDown, RefreshCw, Copy, Volume2, Eye, PanelLeftOpen, PanelLeftClose, CreditCard, Maximize2, Minimize2 } from 'lucide-react';
import katex from 'katex';
import { useApp } from './state';
import { loadFile, storeFile } from './media';
import { realMode } from './api/client';
import { StarBean } from './StarBean';
import type { Attachment, Subject } from './types';
const ChatContent = lazy(()=>import('./ChatContent').then(m=>({default:m.ChatContent})));
const icons = {maximize:Maximize2,minimize:Minimize2,sidebarOpen:PanelLeftOpen,sidebarClose:PanelLeftClose,creditCard:CreditCard, bot: Bot, forum: MessagesSquare, thumbsUp: ThumbsUp, share: Share2, shield: ShieldAlert, chart: BarChart3, image: ImagePlus, reply: CornerDownRight, eye: Eye, book: BookOpen, calendar: CalendarDays, dashboard: LayoutDashboard, review: Repeat2, chat: MessageSquareText, quiz: ClipboardCheck, folder: FolderOpen, graduation: GraduationCap, settings: Settings, search: Search, bell: Bell, down: ChevronDown, left: ChevronLeft, right: ChevronRight, arrowUp: ArrowUpRight, arrow: ArrowRight, plus: Plus, check: Check, checkCircle: CheckCircle2, x: X, clock: Clock, flame: Flame, trend: TrendingUp, target: Target, more: MoreHorizontal, play: Play, pause: Pause, bookmark: Bookmark, external: ExternalLink, filter: Filter, sliders: SlidersHorizontal, upload: Upload, mic: Mic, send: Send, square: Square, reset: RotateCcw, pin: Pin, lock: Lock, alert: AlertCircle, bulb: Lightbulb, leaf: Leaf, sparkles: Sparkles, menu: Menu, layers: Layers, file: FileText, headphones: Headphones, trash: Trash2, pencil: Pencil, grip: GripVertical, chem: FlaskConical, maths: Calculator, languages: Languages, compass: Compass, sun: Sun, star: Star, help: HelpCircle, list: ListChecks, flag: Flag, question: CircleHelp, arrowDown: ArrowDown, refresh: RefreshCw, copy: Copy, volume: Volume2, Eye };
export type IconName = keyof typeof icons;
export function Icon({ name, size = 19, className = '', ...props }: {
    name: IconName;
    size?: number;
    className?: string;
    style?: CSSProperties;
}) { useInterfaceLanguage(); const Component = icons[name] ?? BookOpen; return <Component size={size} strokeWidth={1.75} className={className} aria-hidden="true" {...props}/>; }
export function Badge({ children, tone = 'neutral' }: {
    children: ReactNode;
    tone?: string;
}) { useInterfaceLanguage(); return <span className={`badge ${tone}`}>{typeof children === 'string' ? ui(children) : children}</span>; }
export function SubjectIcon({ id, size = 'md' }: {
    id: string;
    size?: 'sm' | 'md' | 'lg';
}) { useInterfaceLanguage(); const { catalog } = useApp(); const subject = catalog.subjects.find(s => s.id === id); return <span className={`subject-icon ${size}`} style={{ '--subject': subject?.color ?? '#3c8272' } as CSSProperties}>{id === 'maths' ? <Icon name="maths" size={size === 'lg' ? 28 : 21}/> : id === 'chem' ? <Icon name="chem" size={size === 'lg' ? 28 : 21}/> : id === 'all' ? <Icon name="review"/> : <span>{subject?.icon ?? ui("學")}</span>}</span>; }
export function Progress({ value, color = '#2d7460', className = '' }: {
    value: number;
    color?: string;
    className?: string;
}) { useInterfaceLanguage(); return <div className={`progress ${className}`} role="progressbar" aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${Math.max(0, Math.min(100, value))}%`, background: color }}/></div>; }
export function PageHeading({ eyebrow, title, description, action }: {
    eyebrow?: string;
    title: string;
    description?: string;
    action?: ReactNode;
}) { useInterfaceLanguage(); return <header className="page-heading"><div>{eyebrow && <div className="eyebrow">{ui(eyebrow)}</div>}<h1>{ui(title)}</h1>{description && <p>{ui(description)}</p>}</div>{action && <div className="heading-actions">{action}</div>}</header>; }
export function Empty({ icon = 'book', title, description, action }: {
    icon?: IconName;
    title: string;
    description: string;
    action?: ReactNode;
}) {
    useInterfaceLanguage();
    const mood = icon === 'alert' ? 'error' : icon === 'leaf' || icon === 'checkCircle' ? 'celebrate' : 'comfort';
    return <div className="empty-state"><div className="empty-mascot"><StarBean mood={mood} size={74}/></div><h3>{ui(title)}</h3><p>{ui(description)}</p>{action}</div>;
}
export function Modal({ title, subtitle, children, onClose, wide = false }: {
    title: string;
    subtitle?: string;
    children: ReactNode;
    onClose: () => void;
    wide?: boolean;
}) { useInterfaceLanguage(); const titleId = useId(); const ref = useRef<HTMLDialogElement>(null); useEffect(() => { const dialog = ref.current!; dialog.showModal(); const cancel = (e: Event) => { e.preventDefault(); onClose(); }; dialog.addEventListener('cancel', cancel); return () => { dialog.removeEventListener('cancel', cancel); dialog.close(); }; }, []); return <dialog ref={ref} aria-labelledby={titleId} className={`modal ${wide ? 'wide' : ''}`} onClick={e => { if (e.target === ref.current)
    onClose(); }}><div className="modal-header"><div><h2 id={titleId}>{ui(title)}</h2>{subtitle && <p>{ui(subtitle)}</p>}</div><button className="icon-btn" aria-label={ui("關閉視窗")} onClick={onClose}><Icon name="x"/></button></div><div className="modal-body">{children}</div></dialog>; }
export function Confirm({ title, description, onConfirm, onClose }: {
    title: string;
    description: string;
    onConfirm: () => void;
    onClose: () => void;
}) { useInterfaceLanguage(); return <Modal title={title} onClose={onClose}><p className="muted">{description}</p><div className="modal-actions"><button className="btn secondary" onClick={onClose}>{ui("取消")}</button><button className="btn danger" onClick={onConfirm}>{ui("確定")}</button></div></Modal>; }
export function Tabs({ items, value, onChange }: {
    items: {
        id: string;
        label: string;
        count?: number;
    }[];
    value: string;
    onChange: (id: string) => void;
}) { useInterfaceLanguage(); return <div className="tabs" role="tablist">{items.map(item => <button type="button" role="tab" aria-selected={value === item.id} key={item.id} className={value === item.id ? 'active' : ''} onClick={() => onChange(item.id)}>{ui(item.label)}{item.count !== undefined && <span>{item.count}</span>}</button>)}</div>; }
export function Formula({ tex }: {
    tex: string;
}) { useInterfaceLanguage(); try {
    return <div className="math-formula" dangerouslySetInnerHTML={{ __html: katex.renderToString(tex, { throwOnError: false, trust: false, displayMode: true }) }}/>;
}
catch {
    return <code>{tex}</code>;
} }
export function RichText({text,assistant=true,complete=true,...actions}:{text:string;assistant?:boolean;complete?:boolean;onExerciseAnswer?:(index:number)=>void;onExerciseAssist?:(index:number,kind:'hint'|'answer')=>void}) {return <Suspense fallback={<div className="rich-text">{assistant?ui('正在整理回覆…'):text}</div>}><ChatContent text={text} assistant={assistant} complete={complete} {...actions}/></Suspense>;}
export function SectionTitle({ title, link, to, children }: {
    title: string;
    link?: string;
    to?: string;
    children?: ReactNode;
}) { useInterfaceLanguage(); return <div className="section-title"><h2>{ui(title)}</h2>{children ?? (to && <Link className="text-link" to={to}>{link ?? ui("查看全部")}<Icon name="arrow" size={15}/></Link>)}</div>; }
export function NetworkError({ error, retry }: {
    error: string;
    retry: () => void;
}) { useInterfaceLanguage(); return <Empty icon="alert" title={ui("暫時未能載入")} description={ui(error)} action={<button className="btn secondary" onClick={retry}><Icon name="refresh"/>{ui("重新嘗試")}</button>}/>; }
export function PlanGate({ requiredPlan, title, description, compact = false }: {
    requiredPlan: 'Plus' | 'Pro';
    title: string;
    description: string;
    compact?: boolean;
}) {
    useInterfaceLanguage();
    return (
        <section className={`plan-gate ${compact ? 'compact' : ''}`}>
            <div className="plan-gate-icon"><Icon name="lock" size={compact ? 17 : 22}/></div>
            <div className="plan-gate-copy">
                <div className="plan-gate-head">
                    <Badge tone="green">{requiredPlan}</Badge>
                    <h3>{ui(title)}</h3>
                </div>
                <p>{ui(description)}</p>
            </div>
            <Link className="btn primary" to="/billing">{ui("升級至 {0}", [requiredPlan])}<Icon name="arrow" size={14}/></Link>
        </section>
    );
}
export function Skeleton({ rows = 3 }: {
    rows?: number;
}) { useInterfaceLanguage(); return <div className="skeleton-block" aria-label={ui("正在載入")}>{Array.from({ length: rows }, (_, i) => <div className="skeleton" key={i}/>)}</div>; }
export function AttachmentPreview({ attachment, onRemove }: {
    attachment: Attachment;
    onRemove?: () => void;
}) { useInterfaceLanguage(); const [url, setUrl] = useState(''); useEffect(() => { let live = true; let objectUrl = ''; loadFile(attachment.id).then(blob => { if (blob && live) {
    objectUrl = URL.createObjectURL(blob);
    setUrl(objectUrl);
} }).catch(() => { }); return () => { live = false; if (objectUrl)
    URL.revokeObjectURL(objectUrl); }; }, [attachment.id]); return <div className="attachment-preview">{attachment.type.startsWith('image/') ? (url ? <img src={url} alt={attachment.name}/> : <span>{ui("正在讀取圖片…")}</span>) : url ? <audio controls src={url}/> : <span>{ui("正在讀取錄音…")}</span>}<span className="attachment-name">{attachment.name}</span>{onRemove && <button className="icon-btn" aria-label={ui("移除 {0}", [attachment.name])} onClick={onRemove}><Icon name="x" size={15}/></button>}</div>; }
export function MediaInput({ onAttached, allowImage = true }: {
    onAttached: (attachment: Attachment) => void;
    allowImage?: boolean;
}) {
    useInterfaceLanguage();
    const { mutate, toast, refreshStudent } = useApp();
    const input = useRef<HTMLInputElement>(null);
    const recorder = useRef<AudioRecordingSession | null>(null);
    const recordingTimeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const [recording, setRecording] = useState(false);
    const [busy, setBusy] = useState(false);
    useEffect(() => () => {
        clearTimeout(recordingTimeout.current);
        recorder.current?.cancel();
        recorder.current = null;
    }, []);
    const attach = async (file: Blob, name: string) => { setBusy(true); try {
        if (!file.type.startsWith('image/') && !file.type.startsWith('audio/'))
            throw new Error('請選擇圖片或錄音檔案');
        const attachment = await storeFile(file, name);
        if (!realMode)
            await mutate('/attachments', 'POST', attachment);
        else
            await refreshStudent();
        onAttached(attachment);
        toast(realMode ? '附件已保存至你的帳戶' : '附件已保存在本機');
    }
    catch (e) {
        toast((e as Error).message, 'error');
    }
    finally {
        setBusy(false);
    } };
    const finishRecording = async (session: AudioRecordingSession) => {
        clearTimeout(recordingTimeout.current);
        setRecording(false);
        setBusy(true);
        try {
            const blob = await session.stop();
            if (recorder.current === session && blob.size) {
                const extension = (blob.type || session.mimeType).includes('mp4') ? 'm4a' : 'webm';
                await attach(blob, `口語錄音.${extension}`);
            }
        } catch (error) {
            if (recorder.current === session) toast((error as Error).message, 'error');
        } finally {
            recorder.current = null;
            setBusy(false);
        }
    };
    const record = async () => {
        if (recorder.current) return finishRecording(recorder.current);
        setBusy(true);
        try {
            const session = await startAudioRecording({ preferredMimeTypes: ['audio/webm', 'audio/mp4'] });
            // A permission prompt can resolve after the input has unmounted.
            if (!input.current) return session.cancel();
            recorder.current = session;
            setRecording(true);
            // Collect and attach the result at the limit, just like a manual stop.
            recordingTimeout.current = setTimeout(() => void finishRecording(session), 120000);
        } catch (e) {
            toast((e as Error).name === 'NotAllowedError' ? '麥克風權限未開啟；可在瀏覽器設定允許，或改用文字與上傳音訊。' : (e as Error).message, 'error');
        } finally {
            setBusy(false);
        }
    };
    return <div className="media-input"><input type="file" ref={input} hidden accept={allowImage ? 'image/png,image/jpeg,image/webp,audio/*' : 'audio/*'} onChange={e => { const file = e.target.files?.[0]; if (file)
        void attach(file, file.name); e.target.value = ''; }}/><button type="button" className="icon-btn" disabled={busy} aria-label={allowImage ? ui("上傳圖片或錄音") : ui("上傳錄音")} title={ui("上傳附件")} onClick={() => input.current?.click()}><Icon name="upload" size={18}/></button><button type="button" className={`icon-btn ${recording ? 'recording' : ''}`} disabled={busy} aria-label={recording ? ui("停止錄音") : ui("開始錄音")} title={recording ? ui("停止錄音") : ui("錄製口語（最長兩分鐘）")} onClick={() => void record()}><Icon name={recording ? 'square' : 'mic'} size={18}/></button>{recording && <span className="record-label">{ui("錄音中 · 按方塊停止")}</span>}{busy && <span className="small muted">{ui("儲存中…")}</span>}</div>;
}
export function TinyChart({ values, color = '#34836b' }: {
    values: number[];
    color?: string;
}) { useInterfaceLanguage(); const max = Math.max(...values, 1); const points = values.map((v, i) => `${i * 280 / (values.length - 1)},${80 - v / max * 65}`).join(' '); return <svg viewBox="0 0 280 90" className="tiny-chart" role="img" aria-label={ui("最近七天學習時間變化")}><defs><linearGradient id={`chart-${color.replace('#', '')}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={color} stopOpacity=".15"/><stop offset="100%" stopColor={color} stopOpacity="0"/></linearGradient></defs>{[15, 45, 75].map(y => <line key={y} x1="0" x2="280" y1={y} y2={y} stroke="#e7ece7" strokeDasharray="3 5"/>)}<polygon points={`0,90 ${points} 280,90`} fill={`url(#chart-${color.replace('#', '')})`}/><polyline points={points} stroke={color} fill="none" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round"/>{values.map((v, i) => <circle key={i} cx={i * 280 / (values.length - 1)} cy={80 - v / max * 65} r={i === values.length - 1 ? 4 : 2.5} fill={color}/>)}</svg>; }
