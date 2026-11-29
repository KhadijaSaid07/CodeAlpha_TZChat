import { createContext, useContext, useEffect, useRef, useState } from "react";
import { getAccessToken, wsUrl } from "../api/client";
import CallModal from "../components/CallModal";
import { useAuth } from "./AuthContext";

const CallContext = createContext(null);

export function CallProvider({ children }) {
  const { user } = useAuth();
  const [activeCall, setActiveCall] = useState(null);
  const callWsRef = useRef(null);
  const signalHandlerRef = useRef(null);

  // Maintain a dedicated signaling WebSocket for the active call so it stays
  // alive even when the user minimizes the call and navigates to other pages.
  useEffect(() => {
    if (!activeCall?.conversationId || !user?.id) return undefined;
    const token = getAccessToken();
    if (!token) return undefined;

    const ws = new WebSocket(wsUrl(`/ws/chat/${activeCall.conversationId}/?token=${token}`));
    callWsRef.current = ws;

    ws.onmessage = (ev) => {
      try {
        const data = JSON.parse(ev.data);
        if (data.type === "call_signal" && data.payload && signalHandlerRef.current) {
          signalHandlerRef.current(data.payload);
        }
      } catch {
        // Ignore malformed frame
      }
    };

    return () => {
      if (ws.readyState === WebSocket.CONNECTING) {
        ws.onopen = () => ws.close();
      } else {
        ws.close();
      }
      if (callWsRef.current === ws) callWsRef.current = null;
    };
  }, [activeCall?.conversationId, user?.id]);

  function startCall(config) {
    setActiveCall({
      ...config,
      startedAt: Date.now(),
    });
  }

  function endCall() {
    setActiveCall(null);
  }

  return (
    <CallContext.Provider value={{ activeCall, startCall, endCall }}>
      {children}
      {activeCall && user && (
        <CallModal
          key={`${activeCall.conversationId}-${activeCall.startedAt}`}
          callType={activeCall.callType}
          chatTitle={activeCall.chatTitle}
          currentUser={user}
          participants={activeCall.participants || []}
          isPeerOnline={Boolean(activeCall.isPeerOnline)}
          wsRef={callWsRef}
          incomingSignalRef={signalHandlerRef}
          autoJoin={Boolean(activeCall.autoJoin)}
          onClose={endCall}
        />
      )}
    </CallContext.Provider>
  );
}

export function useCall() {
  return useContext(CallContext);
}
