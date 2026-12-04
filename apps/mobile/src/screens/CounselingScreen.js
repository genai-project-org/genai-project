import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
  TextInput,
  Alert,
  ActivityIndicator,
} from "react-native";
import {
  Heart,
  Briefcase,
  GraduationCap,
  Send,
  Square,
  Database,
  Sparkles,
  Clock,
  Trash2,
  Copy,
  Check,
  Pencil,
  Flag,
} from "lucide-react-native";
import * as Clipboard from "expo-clipboard";
import Markdown from "react-native-markdown-display";
import api from "../api";
import { errorDetail, isOutOfCredits } from "../apiError";
import ScreenHeader from "../components/ScreenHeader";
import ReportButton from "../components/ReportButton";
import { colors, spacing, fontSize, radii } from "../theme";

const MODES = [
  {
    key: "career",
    label: "Career",
    Icon: Briefcase,
    hint: "Confidential career advice. India tech context.",
    placeholder: "Ask about your career move, skills, salary, next role…",
  },
  {
    key: "psychology",
    label: "Wellness",
    Icon: Heart,
    hint: "Not a licensed therapist. Compassionate listening.",
    placeholder: "What's on your mind? This is a safe space.",
  },
  {
    key: "academic",
    label: "Academic",
    Icon: GraduationCap,
    hint: "Study plans, exam strategies, free resources.",
    placeholder: "Ask about a subject, exam, or study plan…",
  },
];

// Backend limits (CounselRequest in counseling_routes.py).
const MIN_LEN = 3;
const MAX_LEN = 4000;

const OUT_OF_CREDITS_TEXT =
  "You are out of credits for this. Recharge to continue, then ask again.";

const asText = (v) => (typeof v === "string" ? v : v == null ? "" : String(v));

function shortDate(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  try {
    return d.toLocaleDateString();
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

// History rows normalised to { id, mode, q, a, ts, flagged }.
function normaliseHistory(items) {
  return (Array.isArray(items) ? items : [])
    .filter((it) => it && typeof it === "object")
    .map((it) => ({
      id: it.id,
      mode: asText(it.mode),
      q: asText(it.question),
      a: asText(it.answer),
      ts: it.created_at,
      flagged: !!it.flagged,
    }));
}

export default function CounselingScreen({ navigation }) {
  const [mode, setMode] = useState("career");
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [history, setHistory] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState(null);
  const [showHistory, setShowHistory] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [editIdx, setEditIdx] = useState(null);
  const [editDraft, setEditDraft] = useState("");
  const [copiedIdx, setCopiedIdx] = useState(null);
  const [flaggingIdx, setFlaggingIdx] = useState(null);
  const scrollRef = useRef(null);
  const abortControllerRef = useRef(null);
  const pendingRestore = useRef(null);
  const copyTimer = useRef(null);
  const activeMode = MODES.find((m) => m.key === mode) || MODES[0];

  const stopGeneration = () => {
    abortControllerRef.current?.abort();
  };

  // History lives on the backend so it follows the user across devices.
  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const { data } = await api.get("/counseling/history");
      setHistory(normaliseHistory(data?.items));
      setHistoryError(null);
    } catch (e) {
      setHistoryError(
        isOutOfCredits(e) ? null : errorDetail(e, "Could not load history.")
      );
    } finally {
      setHistoryLoading(false);
    }
  }, []);
  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  // Reset the thread when the mode changes, unless a history item is being restored.
  useEffect(() => {
    if (pendingRestore.current) {
      setMessages(pendingRestore.current);
      pendingRestore.current = null;
    } else {
      setMessages([]);
    }
    setEditIdx(null);
  }, [mode]);
  useEffect(() => {
    const t = setTimeout(
      () => scrollRef.current?.scrollToEnd({ animated: true }),
      100
    );
    return () => clearTimeout(t);
  }, [messages, loading]);
  useEffect(() => () => clearTimeout(copyTimer.current), []);

  // `replaceAt` is the index of an existing question being re-asked; its old answer is
  // swapped in place. Counseling turns are independent (the backend sends no thread
  // history to the model), so editing one exchange must not disturb the others.
  // Call this explicitly, never as a bare press handler, or the event lands in `text`.
  const send = async (overrideText, replaceAt) => {
    const resending = typeof overrideText === "string";
    const text = (resending ? overrideText : input).trim();
    if (text.length < MIN_LEN || loading) return;
    if (!resending) setInput("");
    setLoading(true);

    if (resending) {
      setMessages((prev) => {
        const next = [...prev];
        if (!next[replaceAt]) return prev;
        next[replaceAt] = { ...next[replaceAt], text };
        if (next[replaceAt + 1]?.role === "assistant")
          next.splice(replaceAt + 1, 1);
        return next;
      });
    } else {
      setMessages((prev) => [...prev, { role: "user", text }]);
    }

    // Appends for a new question; slots in right after the question when re-asking.
    const place = (reply) =>
      setMessages((prev) => {
        if (!resending) return [...prev, reply];
        const next = [...prev];
        next.splice(Math.min(replaceAt + 1, next.length), 0, reply);
        return next;
      });

    const sentMode = mode;
    try {
      const controller = new AbortController();
      abortControllerRef.current = controller;
      const { data } = await api.post(
        "/counseling",
        { mode: sentMode, message: text },
        { signal: controller.signal }
      );
      const responseText = asText(data?.response);
      place({
        role: "assistant",
        text: responseText,
        source: data?.source,
        score: data?.score,
        disclaimer: data?.disclaimer,
        credits: data?.credits_used,
        historyId: data?.id,
      });
      // The backend already persisted this exchange; mirror it locally (newest first).
      if (data?.id != null) {
        setHistory((prev) => [
          {
            id: data.id,
            mode: sentMode,
            q: text,
            a: responseText,
            ts: new Date().toISOString(),
            flagged: false,
          },
          ...prev,
        ]);
      }
    } catch (e) {
      if (e?.code === "ERR_CANCELED" || e?.name === "CanceledError") {
        // User tapped Stop — no error message added.
        return;
      }
      // 402: the global interceptor already shows the recharge prompt, so only leave
      // an inline hint here instead of a second alert.
      place({
        role: "assistant",
        text: isOutOfCredits(e)
          ? OUT_OF_CREDITS_TEXT
          : errorDetail(e, "Counsel failed. Please try again."),
        source: "error",
      });
    } finally {
      setLoading(false);
    }
  };

  const copyText = async (text, i) => {
    try {
      await Clipboard.setStringAsync(asText(text));
      setCopiedIdx(i);
      clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopiedIdx(null), 1500);
    } catch {
      Alert.alert("Copy failed", "Could not copy that message.");
    }
  };

  const startEdit = (i, text) => {
    setEditDraft(asText(text));
    setEditIdx(i);
  };

  const saveEdit = (i) => {
    const next = editDraft.trim();
    setEditIdx(null);
    if (next.length < MIN_LEN || next === messages[i]?.text) return;
    editExchange(i, next);
  };

  const editExchange = async (idx, newText) => {
    if (loading) return;
    const old = messages[idx + 1];
    if (old?.role === "assistant" && old.historyId != null) {
      // Remove the superseded exchange so stored history matches what is on screen.
      await api.delete(`/counseling/history/${old.historyId}`).catch(() => {});
      setHistory((prev) => prev.filter((h) => h.id !== old.historyId));
    }
    await send(newText, idx);
  };

  // A personal bookmark on the exchange (separate from "Report", which goes to moderation).
  const toggleFlag = async (idx) => {
    const ans = messages[idx + 1];
    if (ans?.role !== "assistant" || ans.historyId == null) {
      Alert.alert("Not yet", "Wait for the reply, then you can flag it.");
      return;
    }
    if (flaggingIdx !== null) return;
    setFlaggingIdx(idx);
    try {
      const { data } = await api.post(
        `/counseling/history/${ans.historyId}/flag`
      );
      const flagged = !!data?.flagged;
      setMessages((prev) =>
        prev.map((m) =>
          m.role === "assistant" && m.historyId === ans.historyId
            ? { ...m, flagged }
            : m
        )
      );
      setHistory((prev) =>
        prev.map((h) => (h.id === ans.historyId ? { ...h, flagged } : h))
      );
    } catch (e) {
      if (!isOutOfCredits(e))
        Alert.alert(
          "Flag failed",
          errorDetail(e, "Could not flag that exchange.")
        );
    } finally {
      setFlaggingIdx(null);
    }
  };

  const openHistory = (h) => {
    if (loading) return;
    setShowHistory(false);
    setEditIdx(null);
    // historyId travels with the restored answer so Edit and Flag work on it too.
    const restored = [
      { role: "user", text: h.q },
      {
        role: "assistant",
        text: h.a,
        historyId: h.id,
        flagged: h.flagged,
        restored: true,
      },
    ];
    const known = MODES.some((m) => m.key === h.mode);
    if (known && h.mode !== mode) {
      pendingRestore.current = restored;
      setMode(h.mode);
    } else {
      setMessages(restored);
    }
  };

  const clearHistory = () => {
    Alert.alert(
      "Clear history?",
      "This removes all your previous counseling conversations on every device.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Clear",
          style: "destructive",
          onPress: async () => {
            setClearing(true);
            try {
              await api.delete("/counseling/history");
              setHistory([]);
              // Entries are gone server-side, so on-screen answers can no longer be flagged/replaced.
              setMessages((prev) =>
                prev.map((m) =>
                  m.historyId != null
                    ? { ...m, historyId: undefined, flagged: false }
                    : m
                )
              );
            } catch (e) {
              if (!isOutOfCredits(e))
                Alert.alert(
                  "Error",
                  errorDetail(e, "Could not clear history.")
                );
            } finally {
              setClearing(false);
            }
          },
        },
      ]
    );
  };

  const canSend = input.trim().length >= MIN_LEN;

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: colors.bg }}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      testID="counseling-screen"
    >
      <ScreenHeader
        title="Counseling"
        navigation={navigation}
        right={
          <TouchableOpacity
            onPress={() => setShowHistory((v) => !v)}
            testID="counseling-history-toggle"
            accessibilityLabel="Conversation history"
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 4,
              paddingHorizontal: 10,
              paddingVertical: 6,
              borderRadius: radii.full,
              borderWidth: 1,
              borderColor: showHistory ? colors.primary : colors.border,
              backgroundColor: showHistory ? colors.primaryDim : "transparent",
            }}
          >
            <Clock
              color={showHistory ? colors.primary : colors.textMuted}
              size={14}
            />
            {history.length > 0 && (
              <Text
                testID="counseling-history-count"
                style={{ color: colors.primary, fontSize: fontSize.xs }}
              >
                {history.length}
              </Text>
            )}
          </TouchableOpacity>
        }
      />
      <View
        style={{
          flexDirection: "row",
          paddingHorizontal: spacing.md,
          paddingTop: spacing.md,
          gap: 6,
        }}
      >
        {MODES.map((m) => (
          <TouchableOpacity
            key={m.key}
            onPress={() => setMode(m.key)}
            disabled={loading}
            testID={`counseling-mode-${m.key}`}
            style={{
              flex: 1,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 4,
              paddingVertical: 10,
              borderRadius: radii.md,
              borderWidth: 1,
              opacity: loading && mode !== m.key ? 0.5 : 1,
              borderColor: mode === m.key ? colors.primary : colors.border,
              backgroundColor:
                mode === m.key ? colors.primaryDim : "transparent",
            }}
          >
            <m.Icon
              color={mode === m.key ? colors.primary : colors.textMuted}
              size={13}
            />
            <Text
              style={{
                color: mode === m.key ? colors.primary : colors.textMuted,
                fontSize: fontSize.sm,
                fontWeight: "500",
              }}
            >
              {m.label}
            </Text>
          </TouchableOpacity>
        ))}
      </View>
      <Text
        testID="counseling-mode-hint"
        style={{
          color: colors.textDim,
          fontSize: fontSize.xs,
          paddingHorizontal: spacing.md,
          paddingTop: 6,
        }}
      >
        {activeMode.hint}
      </Text>

      {showHistory && (
        <View
          testID="counseling-history"
          style={{
            marginHorizontal: spacing.md,
            marginTop: spacing.sm,
            borderWidth: 1,
            borderColor: colors.border,
            borderRadius: radii.lg,
            backgroundColor: colors.card,
            overflow: "hidden",
          }}
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              paddingHorizontal: spacing.md,
              paddingVertical: 8,
              borderBottomWidth: 1,
              borderColor: colors.border,
            }}
          >
            <Text
              style={{
                color: colors.textMuted,
                fontSize: fontSize.xs,
                textTransform: "uppercase",
                letterSpacing: 1,
              }}
            >
              Previous conversations
            </Text>
            {history.length > 0 && (
              <TouchableOpacity
                onPress={clearHistory}
                disabled={clearing}
                testID="counseling-history-clear"
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                  opacity: clearing ? 0.5 : 1,
                }}
              >
                <Trash2 color={colors.textMuted} size={12} />
                <Text style={{ color: colors.textMuted, fontSize: fontSize.xs }}>
                  {clearing ? "Clearing…" : "Clear"}
                </Text>
              </TouchableOpacity>
            )}
          </View>
          <ScrollView
            style={{ maxHeight: 220 }}
            nestedScrollEnabled
            keyboardShouldPersistTaps="handled"
          >
            {historyLoading && history.length === 0 ? (
              <View style={{ padding: spacing.lg, alignItems: "center" }}>
                <ActivityIndicator color={colors.primary} size="small" />
              </View>
            ) : historyError && history.length === 0 ? (
              <View
                style={{ padding: spacing.lg, alignItems: "center", gap: 8 }}
              >
                <Text
                  style={{
                    color: colors.textMuted,
                    fontSize: fontSize.sm,
                    textAlign: "center",
                  }}
                >
                  {historyError}
                </Text>
                <TouchableOpacity
                  onPress={loadHistory}
                  testID="counseling-history-retry"
                >
                  <Text style={{ color: colors.primary, fontSize: fontSize.sm }}>
                    Try again
                  </Text>
                </TouchableOpacity>
              </View>
            ) : history.length === 0 ? (
              <Text
                style={{
                  color: colors.textMuted,
                  fontSize: fontSize.sm,
                  padding: spacing.lg,
                  textAlign: "center",
                }}
              >
                No previous conversations yet.
              </Text>
            ) : (
              history.map((h, i) => {
                const hm = MODES.find((m) => m.key === h.mode);
                return (
                  <TouchableOpacity
                    key={`${h.id ?? "h"}-${i}`}
                    onPress={() => openHistory(h)}
                    testID={`counseling-history-item-${i}`}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 8,
                      paddingHorizontal: spacing.md,
                      paddingVertical: 10,
                      borderBottomWidth: i === history.length - 1 ? 0 : 1,
                      borderColor: colors.border + "80",
                    }}
                  >
                    <View
                      style={{
                        paddingHorizontal: 8,
                        paddingVertical: 2,
                        borderRadius: radii.full,
                        backgroundColor: colors.primaryDim,
                      }}
                    >
                      <Text
                        style={{
                          color: colors.primary,
                          fontSize: 10,
                          textTransform: "uppercase",
                        }}
                      >
                        {hm?.label || h.mode || "Other"}
                      </Text>
                    </View>
                    <Text
                      numberOfLines={1}
                      style={{
                        flex: 1,
                        color: colors.text,
                        fontSize: fontSize.sm,
                      }}
                    >
                      {h.q}
                    </Text>
                    {h.flagged ? (
                      <Flag
                        color={colors.warning}
                        fill={colors.warning}
                        size={11}
                      />
                    ) : null}
                    <Text style={{ color: colors.textDim, fontSize: fontSize.xs }}>
                      {shortDate(h.ts)}
                    </Text>
                  </TouchableOpacity>
                );
              })
            )}
          </ScrollView>
        </View>
      )}

      <ScrollView
        ref={scrollRef}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          padding: spacing.md,
          gap: spacing.sm,
          paddingBottom: 40,
        }}
      >
        {messages.length === 0 && (
          <View
            style={{
              backgroundColor: colors.surface,
              borderRadius: radii.lg,
              borderWidth: 1,
              borderColor: colors.border,
              padding: spacing.lg,
              alignItems: "center",
            }}
          >
            <activeMode.Icon color={colors.primary} size={24} />
            <Text
              style={{
                color: colors.text,
                fontSize: fontSize.md,
                marginTop: 8,
                fontWeight: "500",
              }}
            >
              Start a private conversation
            </Text>
            <Text
              style={{
                color: colors.textDim,
                fontSize: fontSize.xs,
                marginTop: 4,
                textAlign: "center",
              }}
            >
              Data lake first. Fresh AI answers = 3 credits.
            </Text>
          </View>
        )}
        {messages.map((m, i) => {
          const isUser = m.role === "user";
          const isError = m.source === "error";
          const answerFlagged = !!messages[i + 1]?.flagged;
          return (
            <View
              key={i}
              style={{
                alignSelf: isUser ? "flex-end" : "flex-start",
                maxWidth: "85%",
                minWidth: isUser && editIdx === i ? "85%" : undefined,
                backgroundColor: isUser ? colors.primary : colors.surface,
                borderRadius: radii.lg,
                borderWidth: isUser ? 0 : 1,
                borderColor: isError ? colors.destructive + "80" : colors.border,
                paddingHorizontal: spacing.md,
                paddingVertical: spacing.sm,
              }}
            >
              {isUser ? (
                editIdx === i ? (
                  <View style={{ gap: 8 }} testID="counseling-edit">
                    <TextInput
                      value={editDraft}
                      onChangeText={setEditDraft}
                      multiline
                      autoFocus
                      maxLength={MAX_LEN}
                      placeholderTextColor={colors.textDim}
                      style={{
                        backgroundColor: colors.bg,
                        color: colors.text,
                        borderRadius: radii.md,
                        paddingHorizontal: 10,
                        paddingVertical: 8,
                        minHeight: 64,
                        maxHeight: 160,
                        fontSize: fontSize.sm,
                        textAlignVertical: "top",
                      }}
                      testID="counseling-edit-input"
                    />
                    <View
                      style={{
                        flexDirection: "row",
                        justifyContent: "flex-end",
                        alignItems: "center",
                        gap: 14,
                      }}
                    >
                      <TouchableOpacity
                        onPress={() => setEditIdx(null)}
                        testID="counseling-edit-cancel"
                      >
                        <Text style={{ color: "#ffffffcc", fontSize: fontSize.xs }}>
                          Cancel
                        </Text>
                      </TouchableOpacity>
                      {(() => {
                        const draft = editDraft.trim();
                        const blocked =
                          loading || draft.length < MIN_LEN || draft === m.text;
                        return (
                          <TouchableOpacity
                            onPress={() => saveEdit(i)}
                            disabled={blocked}
                            testID="counseling-edit-save"
                            style={{
                              backgroundColor: "white",
                              opacity: blocked ? 0.5 : 1,
                              borderRadius: radii.md,
                              paddingHorizontal: 12,
                              paddingVertical: 6,
                            }}
                          >
                            <Text
                              style={{
                                color: colors.primaryStrong,
                                fontSize: fontSize.xs,
                                fontWeight: "600",
                              }}
                            >
                              Ask again
                            </Text>
                          </TouchableOpacity>
                        );
                      })()}
                    </View>
                  </View>
                ) : (
                  <>
                    <Text
                      style={{ color: "white", fontSize: fontSize.sm, lineHeight: 20 }}
                    >
                      {asText(m.text)}
                    </Text>
                    {/* Only this exchange is replaced on edit — counseling turns carry no
                        shared context, so the answers above and below are untouched. */}
                    <View
                      style={{
                        flexDirection: "row",
                        justifyContent: "flex-end",
                        gap: 14,
                        marginTop: 6,
                      }}
                    >
                      <BubbleAction
                        testID={`counseling-copy-${i}`}
                        onPress={() => copyText(m.text, i)}
                        Icon={copiedIdx === i ? Check : Copy}
                        label={copiedIdx === i ? "Copied" : "Copy"}
                      />
                      <BubbleAction
                        testID={`counseling-edit-${i}`}
                        onPress={() => startEdit(i, m.text)}
                        disabled={loading}
                        Icon={Pencil}
                        label="Edit"
                      />
                      <BubbleAction
                        testID={`counseling-flag-${i}`}
                        onPress={() => toggleFlag(i)}
                        disabled={flaggingIdx !== null}
                        Icon={Flag}
                        iconFill={answerFlagged ? "white" : "none"}
                        label={answerFlagged ? "Flagged" : "Flag"}
                      />
                    </View>
                  </>
                )
              ) : isError ? (
                <Text
                  style={{ color: colors.text, fontSize: fontSize.sm, lineHeight: 20 }}
                >
                  {asText(m.text)}
                </Text>
              ) : (
                <>
                  <Markdown style={mdStyles}>{asText(m.text)}</Markdown>
                  {!m.restored && (
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 4,
                        marginTop: 8,
                      }}
                    >
                      {m.source === "kb" ? (
                        <>
                          <Database color="#10b981" size={10} />
                          <Text style={{ color: "#10b981", fontSize: 10 }}>
                            Data Lake · 0 credits
                          </Text>
                        </>
                      ) : (
                        <>
                          <Sparkles color={colors.primary} size={10} />
                          <Text style={{ color: colors.primary, fontSize: 10 }}>
                            Fresh AI · {asText(m.credits ?? 0)} credits
                          </Text>
                        </>
                      )}
                    </View>
                  )}

                  <ReportButton contentType="counseling" contentPreview={m.text} />
                  {m.disclaimer ? (
                    <Text
                      style={{
                        color: colors.textDim,
                        fontSize: 10,
                        marginTop: 6,
                        fontStyle: "italic",
                      }}
                    >
                      {asText(m.disclaimer)}
                    </Text>
                  ) : null}
                </>
              )}
            </View>
          );
        })}
        {loading && (
          <Text style={{ color: colors.textDim, fontSize: fontSize.xs }}>
            Consulting…
          </Text>
        )}
      </ScrollView>
      <View
        style={{
          padding: spacing.sm,
          borderTopWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.bg,
          flexDirection: "row",
          gap: 6,
        }}
      >
        <TextInput
          value={input}
          onChangeText={setInput}
          placeholder={activeMode.placeholder}
          placeholderTextColor={colors.textDim}
          multiline
          maxLength={MAX_LEN}
          style={{
            flex: 1,
            backgroundColor: colors.surface,
            borderColor: colors.border,
            borderWidth: 1,
            borderRadius: radii.md,
            color: colors.text,
            paddingHorizontal: 12,
            paddingVertical: 10,
            maxHeight: 100,
          }}
          testID="counseling-input"
        />
        <TouchableOpacity
          onPress={loading ? stopGeneration : () => send()}
          disabled={!loading && !canSend}
          style={{
            backgroundColor: colors.primary,
            opacity: !loading && !canSend ? 0.5 : 1,
            borderRadius: radii.md,
            paddingHorizontal: 14,
            alignItems: "center",
            justifyContent: "center",
          }}
          testID={loading ? "counseling-stop-btn" : "counseling-send-btn"}
        >
          {loading ? (
            <Square color="white" size={14} fill="white" />
          ) : (
            <Send color="white" size={16} />
          )}
        </TouchableOpacity>
      </View>
    </KeyboardAvoidingView>
  );
}

function BubbleAction({ onPress, Icon, label, testID, disabled, iconFill = "none" }) {
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={disabled}
      testID={testID}
      hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <Icon color="#ffffffcc" fill={iconFill} size={11} />
      <Text style={{ color: "#ffffffcc", fontSize: fontSize.xs }}>{label}</Text>
    </TouchableOpacity>
  );
}

const mdStyles = {
  body: { color: colors.text, fontSize: fontSize.sm, lineHeight: 20 },
  paragraph: { marginTop: 0, marginBottom: 6 },
  strong: { fontWeight: "700" },
  link: { color: colors.primary },
  bullet_list: { marginBottom: 6 },
  ordered_list: { marginBottom: 6 },
  heading1: { color: colors.text, fontSize: fontSize.lg, fontWeight: "700", marginVertical: 6 },
  heading2: { color: colors.text, fontSize: fontSize.md, fontWeight: "600", marginVertical: 4 },
  heading3: { color: colors.text, fontSize: fontSize.sm, fontWeight: "600", marginVertical: 4 },
  blockquote: {
    backgroundColor: colors.surfaceElevated,
    borderLeftWidth: 3,
    borderColor: colors.borderStrong,
    paddingHorizontal: 8,
  },
  code_inline: {
    backgroundColor: colors.surfaceElevated,
    color: colors.primary,
    fontFamily: "Menlo",
    borderRadius: 4,
  },
  code_block: {
    backgroundColor: colors.surfaceElevated,
    color: colors.text,
    padding: 10,
    borderRadius: 8,
    fontFamily: "Menlo",
  },
  fence: {
    backgroundColor: colors.surfaceElevated,
    color: colors.text,
    padding: 10,
    borderRadius: 8,
    fontFamily: "Menlo",
  },
  table: { borderColor: colors.border },
  th: { color: colors.text, padding: 6 },
  td: { color: colors.text, padding: 6 },
  hr: { backgroundColor: colors.border },
};
