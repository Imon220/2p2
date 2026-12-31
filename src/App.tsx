import { useEffect, useState } from 'react';
import {
  KeyRound,
  MessageSquare,
  Plus,
  QrCode,
  WifiOff,
} from 'lucide-react';
import { CallOverlay } from './components/CallOverlay';
import { ChatView } from './components/ChatView';
import { ConnectView } from './components/ConnectView';
import { IdentityView } from './components/IdentityView';
import { PWAInstallButton } from './components/PWAInstallButton';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { useP2PMessenger } from './hooks/useP2PMessenger';

type MainTab = 'chats' | 'connect' | 'identity';

export default function App() {
  const {
    identity,
    contacts,
    messagesByContact,
    connectionStatuses,
    networkMode,
    setNetworkMode,
    turnConfig,
    setTurnConfig,
    relayConfig,
    setRelayConfig,
    connectedRelayCount,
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
    resetHandshake,
    sendMessage,
    sendFileMessage,
    startCall,
    acceptIncomingCall,
    endOrDeclineCall,
    toggleMute,
    toggleCamera,
    switchCamera,
    markContactRead,
    updateDisplayName,
    regenerateKeyPair,
    deleteContact,
  } = useP2PMessenger();

  const isOnline = useOnlineStatus();
  const [activeTab, setActiveTab] = useState<MainTab>('chats');
  const [selectedContactId, setSelectedContactId] = useState<string | null>(null);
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

  const handleSelectContact = (contactId: string) => {
    setSelectedContactId(contactId);
    setActiveTab('chats');
    markContactRead(contactId);
  };

  const totalUnread = contacts.reduce((sum, c) => sum + c.unreadCount, 0);
  const isMobileChatOpen = activeTab === 'chats' && !!selectedContact;

  return (
    <div className="flex h-[100dvh] w-full flex-col bg-slate-50 text-slate-900 dark:bg-[#0B1016] dark:text-slate-100 overflow-hidden">
      {/* Desktop Top Header / Mobile Compact Top Bar (hidden when inside an active mobile chat) */}
      <header
        className={`shrink-0 items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900 ${
          isMobileChatOpen ? 'hidden lg:flex' : 'flex'
        }`}
      >
        <span className="text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0">
          Ключ
        </span>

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
            Подключить по QR
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('identity')}
            className={`whitespace-nowrap shrink-0 transition-colors ${
              activeTab === 'identity'
                ? 'text-teal-700 dark:text-teal-400 font-semibold'
                : 'hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Мой ключ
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
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-slate-800 dark:bg-teal-700 dark:hover:bg-teal-600 whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4" />
            <span>Новый QR</span>
          </button>
        </div>
      </header>

      {/* Main Content Area: 2-column split on Desktop (lg:), single pane on Mobile */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Sidebar (Contact List) */}
        <aside
          className={`flex-col border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 lg:flex lg:w-[360px] lg:shrink-0 ${
            activeTab === 'chats' && !selectedContact ? 'flex w-full' : 'hidden'
          }`}
        >
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Контакты
            </h2>
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {contacts.length}
            </span>
          </div>

          <div className="flex-1 overflow-y-auto pb-20 lg:pb-4">
            {contacts.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                  <QrCode className="h-7 w-7" />
                </div>
                <p className="mt-4 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Пока нет подключённых контактов
                </p>
                <p className="mt-1.5 max-w-xs text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Откройте «Подключить по QR», чтобы связать два устройства напрямую без сервера.
                </p>
                <button
                  type="button"
                  onClick={() => setActiveTab('connect')}
                  className="mt-5 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-teal-700 px-5 py-2.5 text-xs font-semibold text-white transition hover:bg-teal-600"
                >
                  <QrCode className="h-4 w-4" />
                  <span>Создать или сканировать QR</span>
                </button>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {contacts.map((c) => {
                  const status = connectionStatuses[c.id] || 'disconnected';
                  const isSelected = selectedContactId === c.id && activeTab === 'chats';
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => handleSelectContact(c.id)}
                      className={`flex min-h-[64px] w-full items-center gap-3 px-4 py-3 text-left transition ${
                        isSelected
                          ? 'bg-teal-50/70 dark:bg-teal-950/30'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <div className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-slate-900 text-xs font-bold text-white dark:bg-teal-700">
                        {c.displayName.slice(0, 2).toUpperCase()}
                        {status === 'connected' && (
                          <span
                            className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-white bg-emerald-500 dark:border-slate-900"
                            aria-label="В сети"
                          />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {c.displayName}
                          </span>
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
                          <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                            {c.lastMessage ||
                              (status === 'connected'
                                ? 'Прямой P2P-канал открыт'
                                : c.fingerprint)}
                          </p>
                          {c.unreadCount > 0 && (
                            <span className="shrink-0 text-xs font-bold text-teal-700 dark:text-teal-400 tabular-nums">
                              +{c.unreadCount}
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
          className={`min-w-0 flex-1 overflow-y-auto ${
            activeTab === 'chats' && !selectedContact ? 'hidden lg:flex lg:flex-col' : 'flex flex-col'
          }`}
        >
          {activeTab === 'connect' && (
            <ConnectView
              networkMode={networkMode}
              onChangeNetworkMode={setNetworkMode}
              relayEnabled={relayConfig.enabled}
              connectedRelayCount={connectedRelayCount}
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

          {activeTab === 'identity' && identity && (
            <IdentityView
              identity={identity}
              turnConfig={turnConfig}
              relayConfig={relayConfig}
              connectedRelayCount={connectedRelayCount}
              isDark={isDark}
              onToggleTheme={() => setIsDark((prev) => !prev)}
              onUpdateName={updateDisplayName}
              onUpdateTurnConfig={setTurnConfig}
              onUpdateRelayConfig={setRelayConfig}
              onRegenerateKey={regenerateKeyPair}
            />
          )}

          {activeTab === 'chats' && selectedContact && (
            <ChatView
              contact={selectedContact}
              messages={messagesByContact[selectedContact.id] || []}
              status={connectionStatuses[selectedContact.id] || 'disconnected'}
              relayEnabled={relayConfig.enabled && networkMode === 'internet'}
              connectedRelayCount={connectedRelayCount}
              externalCallError={callError}
              onDismissCallError={() => setCallError('')}
              onBack={() => setSelectedContactId(null)}
              onSendMessage={(text) => sendMessage(selectedContact.id, text)}
              onSendFile={(file, kind, durationSec) =>
                sendFileMessage(selectedContact.id, file, kind, durationSec)
              }
              onStartCall={(mode) => startCall(selectedContact.id, mode)}
              onReconnect={() => pingContactNow(selectedContact.id)}
              onOpenConnect={() => setActiveTab('connect')}
              onDeleteContact={() => {
                deleteContact(selectedContact.id);
                setSelectedContactId(null);
              }}
            />
          )}

          {activeTab === 'chats' && !selectedContact && (
            <div className="hidden lg:flex flex-1 flex-col items-center justify-center p-8 text-center">
              <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-white border border-slate-200 text-teal-700 dark:border-slate-800 dark:bg-slate-900 dark:text-teal-400">
                <MessageSquare className="h-8 w-8" />
              </div>
              <h2 className="mt-4 text-lg font-semibold text-slate-900 dark:text-slate-100">
                Выберите чат или подключите новое устройство
              </h2>
              <p className="mt-1.5 max-w-md text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
                Чтобы начать прямое P2P-общение и звонки без сервера, откройте вкладку «Подключить по QR» на двух устройствах или в двух окнах браузера.
              </p>
              <button
                type="button"
                onClick={() => setActiveTab('connect')}
                className="mt-6 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-teal-600"
              >
                <QrCode className="h-4 w-4" />
                <span>Подключить по QR</span>
              </button>
            </div>
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar (only on top-level tabs, hidden inside active chat) */}
      {!isMobileChatOpen && (
        <nav className="fixed bottom-0 left-0 right-0 z-30 grid grid-cols-3 border-t border-slate-200 bg-white/95 backdrop-blur-md pb-safe dark:border-slate-800 dark:bg-slate-900/95 lg:hidden">
          <button
            type="button"
            onClick={() => {
              setSelectedContactId(null);
              setActiveTab('chats');
            }}
            className={`flex min-h-[56px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition ${
              activeTab === 'chats'
                ? 'text-teal-700 dark:text-teal-400 font-semibold'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <MessageSquare className="h-5 w-5" />
            <span>Чаты{totalUnread > 0 ? ` (${totalUnread})` : ''}</span>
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
            <span>Подключить</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setSelectedContactId(null);
              setActiveTab('identity');
            }}
            className={`flex min-h-[56px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition ${
              activeTab === 'identity'
                ? 'text-teal-700 dark:text-teal-400 font-semibold'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <KeyRound className="h-5 w-5" />
            <span>Мой ключ</span>
          </button>
        </nav>
      )}

      {/* Offline Browser Banner */}
      {!isOnline && (
        <div className="fixed bottom-20 left-4 z-40 flex items-center gap-2 rounded-xl bg-amber-600 px-3 py-2 text-xs font-medium text-white shadow-lg lg:bottom-4">
          <WifiOff className="h-4 w-4" />
          <span>Офлайн-режим · Локальная сеть Wi-Fi</span>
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
