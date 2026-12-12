import { publicAssetUrl } from './platform/environment';
import {LanguageSwitch} from './i18n';
import {localizeCatalog} from './i18n-catalog';
import { ui, useInterfaceLanguage } from "./i18n";
import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import type { Catalog, Database, Chat, ChatMessage, Task } from './types';
import { api, getBootstrap, getCatalog, realMode } from './api/client';
import { persistentStorage } from './platform/storage';
import { cancelAllChatGenerations } from './chat-background';
import { Login } from './Login';
import { createLatestRequestTracker, type LatestRequestTracker } from './platform/latest-request';
import { inferRefreshScope, type RefreshScope } from './state-refresh';
import { StarBean } from './StarBean';
import type { BillingView } from './billing-types';

const PartnerApp = lazy(() => import('./partner/PartnerApp').then(m => ({ default: m.PartnerApp })));
const ForumPage = lazy(() => import('./pages/Forum').then(m => ({ default: m.ForumPage })));

interface AppState {
    billing?: BillingView;
    db: Database;
    catalog: Catalog;
    rawCatalog: Catalog;
    refresh: (scope?: RefreshScope) => Promise<void>;
    refreshStudent: () => Promise<void>;
    refreshBilling: () => Promise<void>;
    refreshCatalog: () => Promise<void>;
    applyChatMessage:(chatId:string,message:ChatMessage,user?:ChatMessage)=>void;
    applyChatSnapshot:(chat:Chat)=>void;
    applyTask:(task:Task)=>void;
    mutate: <T = any>(path: string, method?: string, body?: unknown) => Promise<T>;
    toast: (message: string, type?: 'success' | 'error', options?:{duration?:number;action?:{label:string;run:()=>void}}) => ()=>void;
    network: string;
    setNetwork: (mode: string) => void;
}
const Context = createContext<AppState | null>(null);
export function AppProvider({ children }: {
    children: ReactNode;
}) {
    const interfaceLanguage=useInterfaceLanguage();
    const location = useLocation();
    const [loginRequested, setLoginRequested] = useState(false);
    const [db, setDb] = useState<Database>();
    const [catalog, setCatalog] = useState<Catalog>();
    const localizedCatalog = useMemo(() => catalog ? localizeCatalog(catalog, interfaceLanguage) : undefined, [catalog, interfaceLanguage]);
    const catalogRef = useRef<Catalog | undefined>(undefined);
    const studentTrackerRef = useRef(createLatestRequestTracker());
    const billingTrackerRef = useRef(createLatestRequestTracker());
    const catalogTrackerRef = useRef(createLatestRequestTracker());
    const sessionEpochRef = useRef(0);
    const [billing, setBilling] = useState<BillingView>();
    const [error, setError] = useState('');
    const [partnerName, setPartnerName] = useState('');
    const navigate = useNavigate();
    const [auth, setAuth] = useState<{
        setup: boolean;
        registrationMode?: 'closed' | 'passcode' | 'open';
        passwordResetEnabled?: boolean;
    } | null>(null);
    const [network, setNetworkState] = useState(persistentStorage.get('hokse.network') ?? 'normal');
    const [toasts, setToasts] = useState<{
        id: number;
        message: string;
        type: string;
        action?:{label:string;run:()=>void};
    }[]>([]);
    const toast = useCallback((message: string, type = 'success', options?:{duration?:number;action?:{label:string;run:()=>void}}) => { const id = Date.now() + Math.random();const dismiss=()=>setToasts(t=>t.filter(x=>x.id!==id));setToasts(t => [...t.slice(-2), { id, message, type,action:options?.action }]);const timer=setTimeout(dismiss,options?.duration??4200);return ()=>{clearTimeout(timer);dismiss()}; }, []);
    const invalidateSession = useCallback(() => {
        sessionEpochRef.current++;
        studentTrackerRef.current.invalidate();
        billingTrackerRef.current.invalidate();
        catalogTrackerRef.current.invalidate();
    }, []);
    const refreshResource = useCallback(async <T,>(tracker: LatestRequestTracker, read: () => Promise<T>, apply: (data: T) => void) => {
        const epoch = sessionEpochRef.current;
        const { seq } = tracker.start();
        const current = () => epoch === sessionEpochRef.current && tracker.isCurrent(seq);
        try {
            const data = await read();
            if (current()) apply(data);
        } catch (error) {
            if (current()) throw error;
        }
    }, []);
    const refreshStudent = useCallback(() => refreshResource(studentTrackerRef.current, getBootstrap, setDb), [refreshResource]);
    const refreshBilling = useCallback(async () => {
        if (realMode) await refreshResource(billingTrackerRef.current, () => api<BillingView>('/billing'), setBilling);
    }, [refreshResource]);
    const refreshCatalog = useCallback(() => refreshResource(catalogTrackerRef.current, getCatalog, data => {
        catalogRef.current = data;
        setCatalog(data);
    }), [refreshResource]);
    const refresh = useCallback(async (scope: RefreshScope = { student: true, billing: true, catalog: false }) => {
        await Promise.all([
            scope.student && refreshStudent(),
            scope.billing && refreshBilling(),
            (scope.catalog || catalogRef.current === undefined) && refreshCatalog(),
        ]);
    }, [refreshStudent, refreshBilling, refreshCatalog]);
    const applyChatMessage=useCallback((chatId:string,message:ChatMessage,user?:ChatMessage)=>setDb(old=>{if(!old)return old;return {...old,chats:old.chats.map(c=>{if(c.id!==chatId)return c;const messages=[...c.messages];if(user&&!messages.some(m=>m.id===user.id))messages.push(user);const i=messages.findIndex(m=>m.id===message.id);if(i<0)messages.push(message);else if((message.revision??0)>=(messages[i].revision??0))messages[i]=message;return {...c,messages}})}}),[]);
    const applyChatSnapshot=useCallback((chat:Chat)=>setDb(old=>old?{...old,chats:old.chats.map(c=>c.id===chat.id?{...chat,messages:chat.messages.map(m=>{const current=c.messages.find(x=>x.id===m.id);return current&&(current.revision??0)>(m.revision??0)?current:m})}:c)}:old),[]);
    const applyTask=useCallback((task:Task)=>setDb(old=>old?{...old,tasks:old.tasks.map(t=>t.id===task.id?task:t)}:old),[]);
    const load = useCallback(async () => {
        invalidateSession();
        const epoch = sessionEpochRef.current;
        setError('');
        try {
            if (realMode) {
                const status = await api('/auth/status');
                if (epoch !== sessionEpochRef.current) return;
                if (!status.identity) {
                    setAuth({ setup: status.setupRequired, registrationMode: status.registrationMode ?? 'closed', passwordResetEnabled: Boolean(status.passwordResetEnabled) });
                    return;
                }
                setAuth(null);
                if (status.identity.role === 'partner') {
                    setPartnerName(status.identity.name);
                    return;
                }
            }
            await refresh();
        } catch (e) {
            if (epoch === sessionEpochRef.current) setError((e as Error).message);
        }
    }, [invalidateSession, refresh]);
    const loggedOut = useCallback(() => {
        cancelAllChatGenerations();
        catalogRef.current = undefined;
        setDb(undefined);
        setCatalog(undefined);
        setBilling(undefined);
        setPartnerName('');
        void load();
    }, [load]);
    useEffect(() => {
        void load();
        return invalidateSession;
    }, [load, invalidateSession]);
    useEffect(() => {
        window.addEventListener('hokse:unauthorized', loggedOut);
        return () => window.removeEventListener('hokse:unauthorized', loggedOut);
    }, [loggedOut]);
    const setNetwork = (mode: string) => { persistentStorage.set('hokse.network', mode); setNetworkState(mode); toast(mode === 'normal' ? '已恢復正常連線' : mode === 'slow' ? '已開啟慢速網絡示範' : '已開啟連線失敗示範'); };
    const mutate = useCallback(async <T,>(path: string, method = 'POST', body?: unknown) => {
        const epoch = sessionEpochRef.current;
        let result: T;
        try {
            result = await api<T>(path, method, body);
        } catch (e) {
            if (epoch === sessionEpochRef.current) toast((e as Error).message, 'error');
            throw e;
        }
        if (epoch === sessionEpochRef.current) {
            try {
                await refresh(inferRefreshScope(path, method));
            } catch {
                // The write is committed. A refresh failure must not prompt a duplicate submission.
            }
        }
        return result;
    }, [refresh, toast]);
    const fallback = <main className="boot-state"><p>{ui('正在載入')}</p></main>;
    if (auth) {
        if (!auth.setup && location.pathname.startsWith('/forum') && !loginRequested) {
            return <Suspense fallback={fallback}><div className="forum-guest-shell"><header className="forum-guest-topbar"><div className="forum-guest-brand"><img src={publicAssetUrl('favicon.svg')} width="28" alt={ui("學序")}/><strong>{ui("學序 · 同學討論區")}</strong></div><div style={{ display: 'flex', alignItems: 'center', gap: 10 }}><LanguageSwitch/><button type="button" className="btn primary" onClick={() => setLoginRequested(true)}>{ui("登入／註冊參與討論")}</button></div></header><main className="forum-guest-main"><Routes><Route path="/forum" element={<ForumPage guest onRequireLogin={() => setLoginRequested(true)}/>}/><Route path="/forum/post/:postId" element={<ForumPage guest onRequireLogin={() => setLoginRequested(true)}/>}/><Route path="*" element={<ForumPage guest onRequireLogin={() => setLoginRequested(true)}/>}/></Routes></main></div></Suspense>;
        }
        return <Login setup={auth.setup} registrationMode={auth.registrationMode} passwordResetEnabled={auth.passwordResetEnabled} onDone={() => { setLoginRequested(false); void load(); }} onBackToForum={!auth.setup && location.pathname.startsWith('/forum') ? () => setLoginRequested(false) : undefined}/>;
    }
    if (partnerName)
        return <Suspense fallback={fallback}><PartnerApp name={partnerName} onLogout={loggedOut}/></Suspense>;
    if (!realMode && location.pathname.startsWith('/partner'))
        return <Suspense fallback={fallback}><PartnerApp name="Demo Tutor" demo onLogout={() => navigate('/overview')}/></Suspense>;
    if (error)
        return <main className="boot-state"><LanguageSwitch/><StarBean mood="error" size={88} label={ui("星豆")}/><h1>{ui("暫時未能載入學習工作室")}</h1><p>{ui(error)}</p><button className="btn primary" onClick={() => { persistentStorage.set('hokse.network', 'normal'); setNetworkState('normal'); void load(); }}>{ui("恢復正常連線並重試")}</button></main>;
    if (!db || !catalog || !localizedCatalog)
        return <main className="boot-state"><LanguageSwitch/><StarBean mood="thinking" size={88} label={ui("星豆")}/><h1>{ui("把今天的學習，慢慢排好。")}</h1><span className="loading-dots"><i /><i /><i /></span></main>;
    return <Context.Provider value={{ db, billing, catalog: localizedCatalog, rawCatalog: catalog, refresh, refreshStudent, refreshBilling, refreshCatalog, applyChatMessage,applyChatSnapshot,applyTask,mutate, toast, network, setNetwork }}>{children}<div className="toast-stack" aria-live="polite">{toasts.map(t => <div key={t.id} className={`toast ${t.type}`}>{t.type === 'error' ? '!' : '✓'} <span>{ui(t.message)}</span>{t.action&&<><span aria-hidden="true">·</span><button type="button" onClick={()=>{setToasts(old=>old.filter(x=>x.id!==t.id));t.action!.run()}}>{ui(t.action.label)}</button></>}</div>)}</div></Context.Provider>;
}
export function useApp() { const value = useContext(Context); if (!value)
    throw new Error('AppProvider missing'); return value; }
