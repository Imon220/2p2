import { useEffect, useMemo, useRef, useState } from 'react';
import {
  MessageSquare,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  Settings,
  UserPlus,
  WifiOff,
  X,
} from 'lucide-react';
import { CallOverlay } from './components/CallOverlay';
import { ChatView } from './components/ChatView';
import { ConnectView } from './components/ConnectView';
import { IdentityView } from './components/IdentityView';
import { PWAInstallButton } from './components/PWAInstallButton';
import { APP_DISPLAY_VERSION } from './constants/version';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { useP2PMessenger } from './hooks/useP2PMessenger';
import { usePullToRefresh } from './hooks/usePullToRefresh';
import { useWakeLock } from './hooks/useWakeLock';
import { checkForAppUpdate } from './utils/appUpdate';

type MainTab = 'chats' | 'connect' | 'settings';

export default function App() {
  const {
    identity,
    contacts,
    messagesByContact,
    connectionStatuses,
    contactPhases,
    lastPeerSeenAt,
    onlinePresence,
    routeProfiles,
    networkMode,
    setNetworkMode,
    turnConfig,
    setTurnConfig,
    relayConfig,
    setRelayConfig,
    connectedRelayCount,
    totalRelayCount,
    handshakeStage,
    offerToken,
    answerToken,
    inviteToken,
    handshakeError,
    activeCall,
    callError,
    setCallError,
    localStream,
    remoteStream,
    lastConnectedContactId,
    setLastConnectedContactId,
    createOfferQR,
    acceptOfferCreateAnswer,
    completeWithAnswer,
    createInviteQR,
    acceptInviteQR,
    pingContactNow,
    reconnectRelays,
    resetHandshake,
    sendMessage,
    deleteMessage,
    sendFileMessage,
    startCall,
    acceptIncomingCall,
    endOrDeclineCall,
    toggleMute,
    toggleCamera,
    switchCamera,
    markContactRead,
    updateDisplayName,
    renameContact,
    regenerateKeyPair,
    deleteContact,
    exportBackupData,
    importBackupData,
    clearRouteMemory,
  } = useP2PMessenger();

  useWakeLock(activeCall?.status === 'active');

  const isOnline = useOnlineStatus();
  const [activeTab, setActiveTab] = useState<MainTab>('chats');
  const [selectedContactId, setSelectedContactId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [isDark, setIsDark] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('klyuch_theme_v1');
      if (saved === 'dark') return true;
      if (saved === 'light') return false;
      return window.matchMedia('(prefers-color-scheme: dark)').matches;
    } catch {
      return false;
    }
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    localStorage.setItem('klyuch_theme_v1', isDark ? 'dark' : 'light');
  }, [isDark]);

  // Automatically open chat when a fresh P2P handshake completes
  useEffect(() => {
    if (lastConnectedContactId) {
      setSelectedContactId(lastConnectedContactId);
      setActiveTab('chats');
      markContactRead(lastConnectedContactId);
      setLastConnectedContactId(null);
    }
  }, [lastConnectedContactId, markContactRead, setLastConnectedContactId]);

  const selectedContact = contacts.find((c) => c.id === selectedContactId) || null;
  const activeCallContact = activeCall
    ? contacts.find((c) => c.id === activeCall.contactId)
    : undefined;

  const filteredContacts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return contacts;
    return contacts.filter(
      (c) =>
        c.displayName.toLowerCase().includes(q) ||
        c.fingerprint.toLowerCase().includes(q) ||
        (c.lastMessage || '').toLowerCase().includes(q)
    );
  }, [contacts, searchQuery]);

  const handleSelectContact = (contactId: string) => {
    setSelectedContactId(contactId);
    setActiveTab('chats');
    markContactRead(contactId);
  };

  const totalUnread = contacts.reduce((sum, c) => sum + c.unreadCount, 0);

  useEffect(() => {
    document.title =
      totalUnread > 0 ? `(${totalUnread}) Ключ — P2P Звонки и Чат` : 'Ключ — P2P Звонки и Чат';
  }, [totalUnread]);

  const onlineContacts = useMemo(
    () => contacts.filter((c) => onlinePresence[c.id] === 'p2p' || onlinePresence[c.id] === 'relay'),
    [contacts, onlinePresence]
  );
  const isMobileChatOpen = activeTab === 'chats' && !!selectedContact;
  const navDepthRef = useRef(0);
  const tabRef = useRef(activeTab);
  const selectedRef = useRef(selectedContactId);

  useEffect(() => {
    tabRef.current = activeTab;
    selectedRef.current = selectedContactId;
  }, [activeTab, selectedContactId]);

  // Keep a lightweight history entry while inside a chat or secondary tab so Android Back navigates inside the app
  useEffect(() => {
    const insideView = Boolean(selectedContactId || activeTab !== 'chats');
    if (insideView && navDepthRef.current === 0) {
      window.history.pushState({ klyuchView: true }, '');
      navDepthRef.current = 1;
    } else if (!insideView && navDepthRef.current > 0) {
      navDepthRef.current = 0;
    }
  }, [activeTab, selectedContactId]);

  useEffect(() => {
    const onPopState = () => {
      if (document.body.dataset.klyuchOverlay === '1') {
        return;
      }
      if (selectedRef.current) {
        setSelectedContactId(null);
        navDepthRef.current = 0;
      } else if (tabRef.current !== 'chats') {
        setActiveTab('chats');
        navDepthRef.current = 0;
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const handleGlobalRefresh = async () => {
    reconnectRelays();
    await checkForAppUpdate();
  };

  const chatsPull = usePullToRefresh<HTMLDivElement>({
    enabled: activeTab === 'chats' && !selectedContact,
    onRefresh: handleGlobalRefresh,
  });

  const settingsPull = usePullToRefresh<HTMLElement>({
    enabled: activeTab === 'settings',
    onRefresh: handleGlobalRefresh,
  });

  return (
    <div className="flex h-[100dvh] w-full flex-col bg-slate-50 text-slate-900 dark:bg-[#0B1016] dark:text-slate-100 overflow-hidden">
      {/* Desktop Top Header / Mobile Compact Header */}
      <header
        className={`shrink-0 items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 pt-safe pb-2.5 dark:border-slate-800 dark:bg-slate-900 ${
          isMobileChatOpen ? 'hidden lg:flex' : 'flex'
        }`}
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-baseline gap-1.5 shrink-0">
            <span className="text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
              Ключ
            </span>
            <span className="text-[11px] font-medium text-slate-400 dark:text-slate-500 tabular-nums whitespace-nowrap">
              {APP_DISPLAY_VERSION}
            </span>
          </div>
          {networkMode === 'internet' && relayConfig.enabled && contacts.some((c) => c.relaySecret) && (
            <span
              className={`hidden sm:inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${
                connectedRelayCount > 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-amber-600 dark:text-amber-400'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  connectedRelayCount > 0 ? 'bg-emerald-500' : 'bg-amber-500 animate-pulse'
                }`}
              />
              {connectedRelayCount > 0 ? `Сеть ${connectedRelayCount}/${totalRelayCount}` : 'Поиск сети...'}
            </span>
          )}
        </div>

        <nav className="hidden lg:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-300">
          <button
            type="button"
            onClick={() => setActiveTab('chats')}
            className={`whitespace-nowrap shrink-0 transition-colors ${
              activeTab === 'chats'
                ? 'text-teal-700 dark:text-teal-400 font-semibold'
                : 'hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Чаты{totalUnread > 0 ? ` (${totalUnread})` : ''}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('connect')}
            className={`whitespace-nowrap shrink-0 transition-colors ${
              activeTab === 'connect'
                ? 'text-teal-700 dark:text-teal-400 font-semibold'
                : 'hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Добавить контакт
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('settings')}
            className={`whitespace-nowrap shrink-0 transition-colors ${
              activeTab === 'settings'
                ? 'text-teal-700 dark:text-teal-400 font-semibold'
                : 'hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Настройки
          </button>
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <PWAInstallButton />
          <button
            type="button"
            onClick={() => {
              setSelectedContactId(null);
              setActiveTab('connect');
            }}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-teal-600 whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4" />
            <span>Новый чат</span>
          </button>
        </div>
      </header>

      {/* Main Content Area */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Sidebar (Messenger Chat List) */}
        <aside
          className={`flex-col border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 lg:flex lg:w-[360px] lg:shrink-0 ${
            activeTab === 'chats' && !selectedContact ? 'flex w-full' : 'hidden'
          }`}
        >
          {/* Search Bar */}
          {contacts.length > 0 && (
            <div className="border-b border-slate-100 p-3 dark:border-slate-800/80">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Поиск чатов..."
                  className="min-h-[40px] w-full rounded-full bg-slate-100 pl-9 pr-9 text-sm text-slate-900 placeholder:text-slate-400 focus:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-teal-600/30 dark:bg-slate-800 dark:text-slate-100"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Очистить поиск"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-1 text-slate-400 hover:text-slate-600"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Live Online Contacts Strip */}
          {onlineContacts.length > 0 && (
            <div className="border-b border-slate-100 px-3 py-2.5 dark:border-slate-800/80">
              <div className="mb-1.5 flex items-center gap-1.5 px-1 text-[11px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                <span>Сейчас в сети · {onlineContacts.length}</span>
              </div>
              <div className="flex gap-2.5 overflow-x-auto pb-0.5">
                {onlineContacts.map((c) => {
                  const presence = onlinePresence[c.id];
                  const isDirect = presence === 'p2p';
                  return (
                    <button
                      key={`online-${c.id}`}
                      type="button"
                      onClick={() => handleSelectContact(c.id)}
                      className="flex w-14 shrink-0 flex-col items-center gap-1 text-center transition hover:opacity-85"
                    >
                      <div className="relative flex h-11 w-11 items-center justify-center rounded-full bg-gradient-to-br from-teal-600 to-teal-800 text-xs font-bold text-white shadow-sm ring-2 ring-emerald-500/35">
                        {Array.from(c.displayName).slice(0, 2).join('').toUpperCase()}
                        <span
                          className={`absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-white dark:border-slate-900 ${
                            isDirect ? 'bg-emerald-500' : 'bg-sky-500 animate-pulse'
                          }`}
                        />
                      </div>
                      <span className="w-full truncate text-[11px] font-medium text-slate-700 dark:text-slate-300">
                        {c.displayName.split(' ')[0]}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div ref={chatsPull.containerRef} className="flex-1 overflow-y-auto pb-20 lg:pb-4">
            {(chatsPull.pullDistance > 0 || chatsPull.isRefreshing) && (
              <div
                className="flex items-center justify-center overflow-hidden transition-[height] duration-150"
                style={{ height: `${Math.max(chatsPull.pullDistance, chatsPull.isRefreshing ? 48 : 0)}px` }}
              >
                <div className="inline-flex items-center gap-2 rounded-full bg-slate-100 px-3 py-1.5 text-xs font-medium text-teal-700 dark:bg-slate-800 dark:text-teal-300">
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${chatsPull.isRefreshing ? 'animate-spin' : ''}`}
                    style={
                      chatsPull.isRefreshing
                        ? undefined
                        : { transform: `rotate(${Math.round(chatsPull.progress * 180)}deg)` }
                    }
                  />
                  <span>
                    {chatsPull.isRefreshing
                      ? 'Обновление сети...'
                      : chatsPull.isReady
                        ? 'Отпустите для обновления'
                        : 'Потяните для обновления'}
                  </span>
                </div>
              </div>
            )}
            {contacts.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center px-6 py-16 text-center">
                <div className="flex h-16 w-16 items-center justify-center rounded-full bg-teal-50 text-teal-700 dark:bg-teal-950/60 dark:text-teal-400">
                  <UserPlus className="h-7 w-7" />
                </div>
                <p className="mt-4 text-base font-semibold text-slate-900 dark:text-slate-100">
                  У вас пока нет чатов
                </p>
                <p className="mt-1.5 max-w-xs text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Отсканируйте QR-код на телефоне собеседника один раз — дальше чат и звонки работают напрямую.
                </p>
                <button
                  type="button"
                  onClick={() => setActiveTab('connect')}
                  className="mt-5 inline-flex min-h-[46px] items-center gap-2 rounded-full bg-teal-700 px-6 py-2.5 text-sm font-semibold text-white transition hover:bg-teal-600"
                >
                  <QrCode className="h-4 w-4" />
                  <span>Добавить контакт</span>
                </button>
              </div>
            ) : filteredContacts.length === 0 ? (
              <div className="px-6 py-12 text-center text-xs text-slate-500 dark:text-slate-400">
                Ничего не найдено по запросу «{searchQuery}»
              </div>
            ) : (
              <div className="divide-y divide-slate-100/90 dark:divide-slate-800/70">
                {filteredContacts.map((c) => {
                  const status = connectionStatuses[c.id] || 'disconnected';
                  const phase = contactPhases[c.id] || 'idle';
                  const presence = onlinePresence[c.id] || 'offline';
                  const route = routeProfiles[c.id];
                  const isSelected = selectedContactId === c.id && activeTab === 'chats';
                  const lastMsgList = messagesByContact[c.id] || [];
                  const lastMsgObj = lastMsgList[lastMsgList.length - 1];

                  const routeTag =
                    route?.lastTransport === 'host'
                      ? 'Wi-Fi'
                      : route?.lastTransport === 'relay'
                        ? 'TURN'
                        : route?.lastTransport === 'srflx' || route?.lastTransport === 'prflx'
                          ? 'P2P'
                          : '';

                  const previewText = lastMsgObj
                    ? `${lastMsgObj.sender === 'me' ? 'Вы: ' : ''}${lastMsgObj.text}`
                    : status === 'connected'
                      ? `В сети${routeTag ? ` · ${routeTag}` : ''}`
                      : presence === 'relay'
                        ? 'В приложении · подключение...'
                        : phase === 'handshaking'
                          ? 'Подключение...'
                          : phase === 'ice-failed'
                            ? 'Нет прямого P2P (проверьте Wi-Fi / TURN)'
                            : c.relaySecret
                              ? 'Не в сети · авто-связь готова'
                              : 'Обновите QR для авто-связи';

                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => handleSelectContact(c.id)}
                      className={`flex min-h-[70px] w-full items-center gap-3 px-4 py-3 text-left transition ${
                        isSelected
                          ? 'bg-teal-50/80 dark:bg-teal-950/35'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <div className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-teal-600 to-teal-800 text-sm font-bold text-white shadow-sm">
                        {Array.from(c.displayName).slice(0, 2).join('').toUpperCase()}
                        {presence === 'p2p' && (
                          <span
                            className="absolute bottom-0 right-0 h-3.5 w-3.5 rounded-full border-2 border-white bg-emerald-500 dark:border-slate-900"
                            aria-label="В сети (P2P)"
                          />
                        )}
                        {presence === 'relay' && (
                          <span
                            className="absolute bottom-0 right-0 h-3.5 w-3.5 rounded-full border-2 border-white bg-sky-500 animate-pulse dark:border-slate-900"
                            aria-label="В приложении (установка связи)"
                          />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className="truncate text-[15px] font-semibold text-slate-900 dark:text-slate-100">
                              {c.displayName}
                            </span>
                            {presence === 'p2p' && (
                              <span className="shrink-0 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                                онлайн{routeTag ? ` · ${routeTag}` : ''}
                              </span>
                            )}
                            {presence === 'relay' && (
                              <span className="shrink-0 text-[10px] font-medium text-sky-600 dark:text-sky-400">
                                в сети
                              </span>
                            )}
                          </div>
                          {c.lastTimestamp && (
                            <span className="shrink-0 text-[11px] text-slate-400 tabular-nums">
                              {new Date(c.lastTimestamp).toLocaleTimeString('ru-RU', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 flex items-center justify-between gap-2">
                          <p
                            className={`truncate text-xs ${
                              phase === 'ice-failed' && !lastMsgObj
                                ? 'text-amber-600 dark:text-amber-400'
                                : status === 'connected' && !lastMsgObj
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : presence === 'relay' && !lastMsgObj
                                    ? 'text-sky-600 dark:text-sky-400'
                                    : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {previewText}
                          </p>
                          {c.unreadCount > 0 && (
                            <span className="flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full bg-teal-700 px-1.5 text-[11px] font-bold text-white tabular-nums">
                              {c.unreadCount}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </aside>

        {/* Right Workspace */}
        <main
          ref={settingsPull.containerRef}
          className={`min-w-0 flex-1 overflow-y-auto ${
            activeTab === 'chats' && !selectedContact ? 'hidden lg:flex lg:flex-col' : 'flex flex-col'
          }`}
        >
          {activeTab === 'settings' && (settingsPull.pullDistance > 0 || settingsPull.isRefreshing) && (
            <div
              className="flex shrink-0 items-center justify-center overflow-hidden transition-[height] duration-150"
              style={{ height: `${Math.max(settingsPull.pullDistance, settingsPull.isRefreshing ? 48 : 0)}px` }}
            >
              <div className="inline-flex items-center gap-2 rounded-full bg-white px-3 py-1.5 text-xs font-medium text-teal-700 shadow-sm dark:bg-slate-800 dark:text-teal-300">
                <RefreshCw
                  className={`h-3.5 w-3.5 ${settingsPull.isRefreshing ? 'animate-spin' : ''}`}
                  style={
                    settingsPull.isRefreshing
                      ? undefined
                      : { transform: `rotate(${Math.round(settingsPull.progress * 180)}deg)` }
                  }
                />
                <span>
                  {settingsPull.isRefreshing
                    ? 'Обновление и проверка...'
                    : settingsPull.isReady
                      ? 'Отпустите для обновления'
                      : 'Потяните для обновления'}
                </span>
              </div>
            </div>
          )}
          {activeTab === 'connect' && (
            <ConnectView
              networkMode={networkMode}
              onChangeNetworkMode={setNetworkMode}
              relayEnabled={relayConfig.enabled}
              connectedRelayCount={connectedRelayCount}
              totalRelayCount={totalRelayCount}
              handshakeStage={handshakeStage}
              offerToken={offerToken}
              answerToken={answerToken}
              inviteToken={inviteToken}
              handshakeError={handshakeError}
              onCreateOffer={createOfferQR}
              onAcceptOffer={acceptOfferCreateAnswer}
              onCompleteAnswer={completeWithAnswer}
              onCreateInvite={createInviteQR}
              onAcceptInvite={acceptInviteQR}
              onReset={resetHandshake}
            />
          )}

          {activeTab === 'settings' && identity && (
            <IdentityView
              identity={identity}
              turnConfig={turnConfig}
              relayConfig={relayConfig}
              connectedRelayCount={connectedRelayCount}
              totalRelayCount={totalRelayCount}
              routeMemoryCount={Object.keys(routeProfiles).length}
              isDark={isDark}
              onToggleTheme={() => setIsDark((prev) => !prev)}
              onUpdateName={updateDisplayName}
              onUpdateTurnConfig={setTurnConfig}
              onUpdateRelayConfig={setRelayConfig}
              onReconnectRelays={reconnectRelays}
              onRegenerateKey={regenerateKeyPair}
              onExportBackup={exportBackupData}
              onImportBackup={importBackupData}
              onClearRouteMemory={clearRouteMemory}
            />
          )}

          {activeTab === 'chats' && selectedContact && (
            <ChatView
              contact={selectedContact}
              messages={messagesByContact[selectedContact.id] || []}
              status={connectionStatuses[selectedContact.id] || 'disconnected'}
              phase={contactPhases[selectedContact.id] || 'idle'}
              presence={onlinePresence[selectedContact.id] || 'offline'}
              routeProfile={routeProfiles[selectedContact.id]}
              lastSeenAt={lastPeerSeenAt[selectedContact.id]}
              relayEnabled={relayConfig.enabled && networkMode === 'internet'}
              connectedRelayCount={connectedRelayCount}
              totalRelayCount={totalRelayCount}
              externalCallError={callError}
              onDismissCallError={() => setCallError('')}
              onBack={() => setSelectedContactId(null)}
              onSendMessage={(text, replyTo) => sendMessage(selectedContact.id, text, replyTo)}
              onDeleteMessage={(msgId) => deleteMessage(selectedContact.id, msgId)}
              onSendFile={(file, kind, durationSec) =>
                sendFileMessage(selectedContact.id, file, kind, durationSec)
              }
              onStartCall={(mode) => startCall(selectedContact.id, mode)}
              onReconnect={() => pingContactNow(selectedContact.id)}
              onOpenConnect={() => setActiveTab('connect')}
              onOpenSettings={() => setActiveTab('settings')}
              onDeleteContact={() => {
                deleteContact(selectedContact.id);
                setSelectedContactId(null);
              }}
              onRenameContact={(name) => renameContact(selectedContact.id, name)}
            />
          )}

          {activeTab === 'chats' && !selectedContact && (
            <div className="hidden lg:flex flex-1 flex-col items-center justify-center p-8 text-center chat-wallpaper">
              <div className="flex h-16 w-16 items-center justify-center rounded-full bg-white shadow-sm text-teal-700 dark:bg-slate-900 dark:text-teal-400">
                <MessageSquare className="h-8 w-8" />
              </div>
              <h2 className="mt-4 text-lg font-semibold text-slate-900 dark:text-slate-100">
                Выберите чат слева
              </h2>
              <p className="mt-1.5 max-w-sm text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Или добавьте новый контакт по QR-коду, чтобы общаться, отправлять фото/файлы и звонить напрямую.
              </p>
              <button
                type="button"
                onClick={() => setActiveTab('connect')}
                className="mt-6 inline-flex min-h-[44px] items-center gap-2 rounded-full bg-teal-700 px-6 py-2.5 text-sm font-semibold text-white transition hover:bg-teal-600"
              >
                <QrCode className="h-4 w-4" />
                <span>Добавить контакт</span>
              </button>
            </div>
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar */}
      {!isMobileChatOpen && (
        <nav className="fixed bottom-0 left-0 right-0 z-30 grid grid-cols-3 border-t border-slate-200 bg-white/95 backdrop-blur-md pb-safe dark:border-slate-800 dark:bg-slate-900/95 lg:hidden">
          <button
            type="button"
            onClick={() => {
              setSelectedContactId(null);
              setActiveTab('chats');
            }}
            className={`relative flex min-h-[56px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition ${
              activeTab === 'chats'
                ? 'text-teal-700 dark:text-teal-400 font-semibold'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <div className="relative">
              <MessageSquare className="h-5 w-5" />
              {totalUnread > 0 && (
                <span className="absolute -right-2 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-teal-700 px-1 text-[10px] font-bold text-white tabular-nums">
                  {totalUnread}
                </span>
              )}
            </div>
            <span>Чаты</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setSelectedContactId(null);
              setActiveTab('connect');
            }}
            className={`flex min-h-[56px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition ${
              activeTab === 'connect'
                ? 'text-teal-700 dark:text-teal-400 font-semibold'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <QrCode className="h-5 w-5" />
            <span>Новый чат</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setSelectedContactId(null);
              setActiveTab('settings');
            }}
            className={`flex min-h-[56px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition ${
              activeTab === 'settings'
                ? 'text-teal-700 dark:text-teal-400 font-semibold'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <Settings className="h-5 w-5" />
            <span>Настройки</span>
          </button>
        </nav>
      )}

      {/* Offline Browser Banner */}
      {!isOnline && (
        <div className="fixed bottom-20 left-4 z-40 flex items-center gap-2 rounded-full bg-amber-600 px-3.5 py-2 text-xs font-medium text-white shadow-lg lg:bottom-4">
          <WifiOff className="h-4 w-4" />
          <span>Нет интернета · Доступен Wi-Fi режим</span>
        </div>
      )}

      {/* Active / Incoming Call Fullscreen Overlay */}
      {activeCall && (
        <CallOverlay
          call={activeCall}
          contact={activeCallContact}
          localStream={localStream}
          remoteStream={remoteStream}
          onAccept={acceptIncomingCall}
          onEndOrDecline={endOrDeclineCall}
          onToggleMute={toggleMute}
          onToggleCamera={toggleCamera}
          onSwitchCamera={switchCamera}
        />
      )}
    </div>
  );
}
