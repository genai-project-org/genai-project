import React, { useEffect, useRef, useState } from "react";
import {
  View,
  Text,
  ScrollView,
  TextInput,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
  Alert,
  Image,
  ActivityIndicator,
  Modal,
  FlatList,
} from "react-native";
import { useSelector, useDispatch } from "react-redux";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  ArrowLeft,
  Send,
  Square,
  Paperclip,
  X,
  Sparkles,
  Loader as LoaderIcon,
  ChevronDown,
  Check,
  Copy,
} from "lucide-react-native";
import * as ImagePicker from "expo-image-picker";
import * as Clipboard from "expo-clipboard";
import Markdown from "react-native-markdown-display";
import api, { API_BASE } from "../api";
import { setWalletBalance } from "../store/slices/uiSlice";
import { colors, spacing, fontSize, radii } from "../theme";
import ReportButton from "../components/ReportButton";
import WorkspaceTimeline from "../components/WorkspaceTimeline";
import { MentionChips, MentionList } from "../components/MentionPicker";
import { store } from "../store/store";
import { postSSE } from "../services/sse";
import {
  activeMention,
  extractMentions,
  filterConnectors,
  insertMention,
  normalizeConnectors,
  removeMention,
} from "../services/connectors";

export default function ChatScreen({ navigation, route }) {
  const insets = useSafeAreaInsets();
  const { conversationId: initialId, title: initialTitle } = route.params || {};
  const [conversationId, setConversationId] = useState(initialId || null);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [streamText, setStreamText] = useState("");
  const [meta, setMeta] = useState(null);
  const [attachments, setAttachments] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [models, setModels] = useState([]);
  const [selectedModel, setSelectedModel] = useState(null);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  // Workspace: connectors for @-mentions, and the live orchestration run of the reply in flight.
  const [connectors, setConnectors] = useState([]);
  const [caret, setCaret] = useState(null); // null = end of the draft
  const [toolStatus, setToolStatus] = useState(null);
  const [runNotice, setRunNotice] = useState(null);
  const [runPlan, setRunPlan] = useState(null);
  const [runSteps, setRunSteps] = useState([]);
  const scrollRef = useRef(null);
  const abortControllerRef = useRef(null);
  const { access_token } = useSelector((s) => s.auth);
  const dispatch = useDispatch();

  const stopGeneration = () => {
    abortControllerRef.current?.abort();
  };

  useEffect(() => {
    (async () => {
      try {
        const { data } = await api.get("/chat/models");
        if (data?.items?.length) {
          setModels(data.items);
          const def = data.items.find((m) => m.default) || data.items[0];
          setSelectedModel((cur) => cur ?? def.id);
        }
      } catch {}
    })();
  }, []);

  useEffect(() => {
    if (initialId) {
      (async () => {
        try {
          const { data } = await api.get(`/chat/conversations/${initialId}`);
          // Saved replies carry their `plan`/`steps`, so MessageBubble re-renders the timeline.
          setMessages(Array.isArray(data?.messages) ? data.messages : []);
        } catch {}
      })();
    }
  }, [initialId]);

  useEffect(() => {
    const load = () =>
      api
        .get("/mcp/connectors")
        .then(({ data }) => setConnectors(normalizeConnectors(data)))
        .catch(() => {});
    load();
    // Pick up a connector that was just connected on the Connectors screen.
    return navigation?.addListener?.("focus", load);
  }, [navigation]);

  // "@query" being typed right before the caret. The caret comes from onSelectionChange,
  // which can lag onChangeText by one event, hence the clamp.
  const caretPos = Math.min(caret ?? input.length, input.length);
  const mention = streaming ? null : activeMention(input, caretPos);
  const mentionItems = mention ? filterConnectors(connectors, mention.query) : [];
  const mentionedIds = extractMentions(input, connectors);

  const pickMention = (c) => {
    if (!mention) return;
    const next = insertMention(input, mention, c);
    setInput(next.text);
    setCaret(next.caret);
  };

  const openConnector = (connectorId) =>
    navigation.navigate("Connectors", connectorId ? { connect: connectorId } : undefined);

  useEffect(() => {
    const t = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 50);
    return () => clearTimeout(t);
  }, [messages, streamText, runSteps, runPlan]);

  const pickImage = async () => {
    // Uses the Android 13+ system Photo Picker & iOS PHPicker — neither of
    // which requires broad media-library permission. We deliberately do NOT
    // call requestMediaLibraryPermissionsAsync (that requests the deprecated
    // READ_MEDIA_IMAGES permission which Google Play blocks under the photo
    // and video permissions policy).
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      quality: 0.85,
    });
    if (res.canceled) return;
    setUploading(true);
    try {
      const asset = res.assets[0];
      const form = new FormData();
      form.append("file", {
        uri: asset.uri,
        name: asset.fileName || "image.jpg",
        type: asset.mimeType || "image/jpeg",
      });
      const { data } = await api.post("/uploads/image", form, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      setAttachments((a) => [
        ...a,
        {
          url: data.url,
          content_type: data.content_type,
          filename: data.filename,
        },
      ]);
    } catch (err) {
      Alert.alert("Upload failed", err.response?.data?.detail || "Try again");
    } finally {
      setUploading(false);
    }
  };

  const removeAttachment = (idx) =>
    setAttachments((a) => a.filter((_, i) => i !== idx));

  const send = async () => {
    const text = input.trim();
    if ((!text && attachments.length === 0) || streaming) return;
    if (!text) {
      Alert.alert("Add a message", "Please add text along with your image.");
      return;
    }
    const sentAttachments = [...attachments];
    setInput("");
    setCaret(null);
    setAttachments([]);
    setStreaming(true);
    setStreamText("");
    setMeta(null);
    setToolStatus(null);
    setRunNotice(null);
    setRunPlan(null);
    setRunSteps([]);
    const tmpMsg = {
      id: "u" + Date.now(),
      role: "user",
      content: text,
      attachments: sentAttachments,
    };
    setMessages((m) => [...m, tmpMsg]);

    // Accumulated from the SSE events below; committed as one assistant message at the end.
    let finalText = "";
    let finalMeta = null;
    let finalPlan = null;
    let errText = "";
    let savedId = null;
    const stepMap = new Map();

    const onEvent = (obj) => {
      if (obj.type === "conversation") {
        if (obj.conversation_id) setConversationId((cur) => cur || obj.conversation_id);
        // Swap the optimistic id for the real one.
        if (obj.user_message_id) {
          setMessages((m) =>
            m.map((x) => (x.id === tmpMsg.id ? { ...x, id: obj.user_message_id } : x))
          );
        }
      } else if (obj.type === "meta") {
        finalMeta = obj;
        setMeta(obj);
      } else if (obj.type === "delta") {
        if (typeof obj.content === "string") {
          finalText += obj.content;
          setStreamText(finalText);
          setToolStatus(null);
        }
      } else if (obj.type === "plan") {
        finalPlan = { text: obj.text, items: Array.isArray(obj.items) ? obj.items : [] };
        setRunPlan(finalPlan);
      } else if (obj.type === "step") {
        // Each step is re-sent as it moves pending -> running -> done/failed; keep the latest.
        const { type: _type, ...step } = obj;
        if (step.id != null) {
          stepMap.set(step.id, step);
          setRunSteps([...stepMap.values()]);
        }
      } else if (obj.type === "tool_status") {
        // Transient "Using Slack..." status while a connected service is being called.
        setToolStatus(typeof obj.message === "string" ? obj.message : null);
      } else if (obj.type === "warn") {
        if (typeof obj.message === "string") setRunNotice(obj.message);
      } else if (obj.type === "error") {
        errText = typeof obj.message === "string" ? obj.message : "Something went wrong.";
      } else if (obj.type === "saved") {
        savedId = obj.assistant_message_id || null;
        // The stream carries the new balance, so no extra GET /wallet/ round trip.
        if (typeof obj.balance === "number") dispatch(setWalletBalance(obj.balance));
        else api.get("/wallet/").then((r) => dispatch(setWalletBalance(r.data.total))).catch(() => {});
      }
    };

    const commit = () => {
      if (!finalText && stepMap.size > 0) {
        finalText = errText || "The run ended before a final answer was produced.";
      }
      if (!finalText) return;
      setMessages((m) => [
        ...m,
        {
          id: savedId || "a" + Date.now(),
          role: "assistant",
          content: finalText,
          model: finalMeta?.model,
          provider: finalMeta?.provider,
          plan: finalPlan,
          steps: [...stepMap.values()],
        },
      ]);
    };

    const controller = new AbortController();
    abortControllerRef.current = controller;
    const request = (token) =>
      postSSE({
        url: `${API_BASE}/chat/stream`,
        token,
        signal: controller.signal,
        onEvent,
        body: {
          content: text,
          conversation_id: conversationId,
          attachments: sentAttachments,
          model: selectedModel === "iema" ? undefined : selectedModel,
          mentions: extractMentions(text, connectors),
        },
      });

    try {
      try {
        await request(access_token);
      } catch (e) {
        if (e?.status !== 401) throw e;
        // Expired access token: this raw request bypasses the axios interceptor, so let a
        // cheap axios call refresh it (or log the user out), then try once more.
        await api.get("/wallet/");
        await request(store.getState().auth.access_token);
      }
      commit();
      if (errText && finalText !== errText) Alert.alert("AI error", errText);
    } catch (e) {
      if (e?.aborted) {
        // User tapped Stop: keep whatever was already written, no error.
        commit();
        return;
      }
      if (e?.status === 402) {
        // Out of credits is a prompt, not an error wall (same wording as the api.js interceptor).
        Alert.alert(
          "Time for a quick recharge",
          "You need a few more credits for that. Add credits any time; they never expire.",
          [
            { text: "Not now", style: "cancel" },
            { text: "Recharge", onPress: () => navigation.navigate("Billing") },
          ]
        );
        return;
      }
      commit();
      Alert.alert("Chat error", e?.message || "Something went wrong. Please try again.");
    } finally {
      setStreaming(false);
      setStreamText("");
      setMeta(null);
      setToolStatus(null);
      setRunPlan(null);
      setRunSteps([]);
    }
  };

  return (
    <KeyboardAvoidingView
      behavior={"padding"}
      style={{ flex: 1, backgroundColor: colors.bg }}
    >
      {/* Header */}
      <View
        style={{
          paddingTop: insets.top,
          borderBottomWidth: 1,
          borderColor: colors.border,
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: spacing.md,
          paddingBottom: 8,
          gap: 12,
        }}
      >
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={{ padding: 6 }}
        >
          <ArrowLeft color={colors.text} size={22} />
        </TouchableOpacity>
        <Text
          style={{
            color: colors.text,
            fontSize: fontSize.md,
            fontWeight: "600",
            flex: 1,
          }}
          numberOfLines={1}
        >
          {initialTitle || "New Chat"}
        </Text>
      </View>

      <ScrollView
        ref={scrollRef}
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: spacing.md, gap: spacing.lg }}
        keyboardShouldPersistTaps="handled"
      >
        {messages.length === 0 && !streaming && (
          <View style={{ alignItems: "center", paddingTop: 80, gap: 12 }}>
            <View
              style={{
                height: 56,
                width: 56,
                borderRadius: 16,
                backgroundColor: colors.primaryDim,
                borderWidth: 1,
                borderColor: colors.primary,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Image
                source={require("../../assets/logo.png")}
                style={{
                  width: 36,
                  height: 36,
                  resizeMode: "contain",
                  marginRight: 10,
                }}
              />
            </View>
            <Text
              style={{
                color: colors.text,
                fontSize: fontSize.xxl,
                fontWeight: "600",
                letterSpacing: -0.5,
              }}
            >
              How can I help you today?
            </Text>
            <Text
              style={{
                color: colors.textMuted,
                textAlign: "center",
                maxWidth: 320,
              }}
            >
              Pick any model below. Messages cost 1 credit on everyday models and
              more on advanced ones; images cost +3 each.
            </Text>
          </View>
        )}
        {messages.map((m, i) => (
          <MessageBubble key={m?.id ?? `m-${i}`} message={m || {}} onConnect={openConnector} />
        ))}
        {streaming && (runPlan || runSteps.length > 0) && (
          <WorkspaceTimeline plan={runPlan} steps={runSteps} live onConnect={openConnector} />
        )}
        {streaming && !!runNotice && (
          <Text style={{ color: colors.warning, fontSize: fontSize.xs }} testID="chat-run-notice">
            {runNotice}
          </Text>
        )}
        {streaming && streamText.length > 0 && (
          <MessageBubble
            message={{
              role: "assistant",
              content: streamText,
              streaming: true,
              model: meta?.model,
            }}
          />
        )}
        {streaming && !streamText && (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <ActivityIndicator size="small" color={colors.primary} />
            <Text style={{ color: colors.textMuted, flexShrink: 1 }} testID="chat-status">
              {toolStatus || (meta?.model ? `Streaming from ${meta.model}...` : "Thinking...")}
            </Text>
          </View>
        )}
      </ScrollView>

      {/* Workspace: connector picker while typing "@...", and the mentions already in the draft */}
      <MentionList items={mentionItems} onPick={pickMention} />
      <MentionChips
        ids={mentionedIds}
        connectors={connectors}
        onRemove={(c) => setInput((v) => removeMention(v, c))}
      />

      {/* Attachments preview */}
      {attachments.length > 0 && (
        <View
          style={{
            paddingHorizontal: spacing.md,
            paddingTop: 8,
            flexDirection: "row",
            flexWrap: "wrap",
            gap: 6,
          }}
        >
          {attachments.map((att, idx) => (
            <View
              key={idx}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                backgroundColor: colors.card,
                borderWidth: 1,
                borderColor: colors.border,
                borderRadius: radii.md,
                paddingHorizontal: 8,
                paddingVertical: 4,
              }}
            >
              <Text
                style={{
                  color: colors.text,
                  fontSize: fontSize.xs,
                  maxWidth: 120,
                }}
                numberOfLines={1}
              >
                {att.filename}
              </Text>
              <TouchableOpacity onPress={() => removeAttachment(idx)}>
                <X color={colors.textMuted} size={14} />
              </TouchableOpacity>
            </View>
          ))}
        </View>
      )}

      {/* Model picker */}
      <View
        style={{
          paddingHorizontal: spacing.md,
          paddingTop: 8,
          flexDirection: "row",
        }}
      >
        <TouchableOpacity
          onPress={() => setModelPickerOpen(true)}
          disabled={streaming}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 4,
            paddingHorizontal: 10,
            paddingVertical: 6,
            borderRadius: radii.md,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.card,
          }}
          testID="model-picker-button"
        >
          <Text style={{ color: colors.text, fontSize: fontSize.xs, fontWeight: "600" }}>
            {models.find((m) => m.id === selectedModel)?.name || "Select model"}
          </Text>
          <ChevronDown color={colors.textMuted} size={14} />
        </TouchableOpacity>
      </View>

      <Modal
        visible={modelPickerOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setModelPickerOpen(false)}
      >
        <TouchableOpacity
          style={{ flex: 1, backgroundColor: "#00000080", justifyContent: "flex-end" }}
          activeOpacity={1}
          onPress={() => setModelPickerOpen(false)}
        >
          <View
            style={{
              backgroundColor: colors.card,
              borderTopLeftRadius: radii.lg,
              borderTopRightRadius: radii.lg,
              paddingBottom: Math.max(insets.bottom, spacing.md),
              paddingTop: spacing.md,
            }}
          >
            <Text
              style={{
                color: colors.textMuted,
                fontSize: fontSize.xs,
                fontWeight: "600",
                paddingHorizontal: spacing.md,
                paddingBottom: 8,
              }}
            >
              CHOOSE MODEL
            </Text>
            <FlatList
              data={models}
              keyExtractor={(m) => m.id}
              renderItem={({ item }) => (
                <TouchableOpacity
                  onPress={() => {
                    setSelectedModel(item.id);
                    setModelPickerOpen(false);
                  }}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    paddingHorizontal: spacing.md,
                    paddingVertical: 12,
                  }}
                >
                  <View style={{ flex: 1, paddingRight: 12 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                      <Text style={{ color: colors.text, fontSize: fontSize.md, fontWeight: "600" }}>
                        {item.name}
                      </Text>
                      {!!item.label && (
                        <View
                          style={{
                            paddingHorizontal: 6,
                            paddingVertical: 2,
                            borderRadius: radii.sm,
                            backgroundColor: colors.primaryDim,
                          }}
                        >
                          <Text style={{ color: colors.primary, fontSize: 10, fontWeight: "600" }}>
                            {item.locked ? "Unlocks with any purchase" : item.label}
                            {item.credits > 1 ? ` · ${item.credits} credits` : ""}
                          </Text>
                        </View>
                      )}
                    </View>
                    {!!item.description && (
                      <Text style={{ color: colors.textMuted, fontSize: fontSize.xs, marginTop: 2 }}>
                        {item.description}
                      </Text>
                    )}
                  </View>
                  {selectedModel === item.id && (
                    <Check color={colors.primary} size={18} />
                  )}
                </TouchableOpacity>
              )}
            />
          </View>
        </TouchableOpacity>
      </Modal>

      {/* Input */}
      <View
        style={{
          borderTopWidth: 1,
          borderColor: colors.border,
          padding: spacing.md,
          paddingBottom: Math.max(insets.bottom, spacing.md),
          flexDirection: "row",
          gap: 8,
          alignItems: "flex-end",
        }}
      >
        <TouchableOpacity
          onPress={pickImage}
          disabled={uploading || streaming}
          style={{
            padding: 12,
            borderRadius: radii.md,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.card,
          }}
        >
          {uploading ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : (
            <Paperclip color={colors.textMuted} size={18} />
          )}
        </TouchableOpacity>
        <TextInput
          value={input}
          onChangeText={setInput}
          onSelectionChange={(e) => setCaret(e?.nativeEvent?.selection?.end ?? null)}
          placeholder="Message IEMA.ai... type @ to use an app"
          placeholderTextColor={colors.textDim}
          multiline
          style={{
            flex: 1,
            minHeight: 44,
            maxHeight: 120,
            borderWidth: 1,
            borderColor: colors.border,
            borderRadius: radii.md,
            backgroundColor: colors.card,
            color: colors.text,
            fontSize: fontSize.md,
            paddingHorizontal: 14,
            paddingVertical: 10,
          }}
          testID="chat-input"
        />
        <TouchableOpacity
          onPress={streaming ? stopGeneration : send}
          disabled={!streaming && !input.trim() && attachments.length === 0}
          style={{
            padding: 12,
            borderRadius: radii.md,
            backgroundColor: colors.primary,
            opacity:
              !streaming && !input.trim() && attachments.length === 0
                ? 0.5
                : 1,
          }}
          testID={streaming ? "chat-stop" : "chat-send"}
        >
          {streaming ? (
            <Square color="#fff" size={16} fill="#fff" />
          ) : (
            <Send color="#fff" size={18} />
          )}
        </TouchableOpacity>
      </View>
    </KeyboardAvoidingView>
  );
}

function CodeBlock({ content, textStyle, testID }) {
  const [copied, setCopied] = useState(false);
  const onCopy = async () => {
    await Clipboard.setStringAsync(content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <View
      testID={testID}
      style={{ backgroundColor: colors.surfaceElevated, borderRadius: 8, marginVertical: 4, overflow: "hidden" }}
    >
      <View style={{ flexDirection: "row", justifyContent: "flex-end", paddingHorizontal: 8, paddingTop: 6 }}>
        <TouchableOpacity onPress={onCopy} style={{ flexDirection: "row", alignItems: "center", gap: 4, padding: 4 }}>
          {copied ? <Check color={colors.primary} size={12} /> : <Copy color={colors.textMuted} size={12} />}
          <Text style={{ color: copied ? colors.primary : colors.textMuted, fontSize: 10 }}>
            {copied ? "Copied" : "Copy"}
          </Text>
        </TouchableOpacity>
      </View>
      <Text style={[textStyle, { backgroundColor: "transparent", paddingTop: 0 }]}>{content}</Text>
    </View>
  );
}

function trimTrailingNewline(content) {
  return typeof content === "string" && content.endsWith("\n") ? content.slice(0, -1) : content;
}

const markdownRules = {
  code_block: (node, children, parent, styles, inheritedStyles = {}) => (
    <CodeBlock
      key={node.key}
      testID="code-block"
      content={trimTrailingNewline(node.content)}
      textStyle={[inheritedStyles, styles.code_block]}
    />
  ),
  fence: (node, children, parent, styles, inheritedStyles = {}) => (
    <CodeBlock
      key={node.key}
      testID="code-fence"
      content={trimTrailingNewline(node.content)}
      textStyle={[inheritedStyles, styles.fence]}
    />
  ),
};

const mdStyles = {
  body: { color: colors.text, fontSize: fontSize.md, lineHeight: 22 },
  code_inline: {
    backgroundColor: colors.surfaceElevated,
    color: colors.primary,
    fontFamily: colors.mono,
    paddingHorizontal: 4,
    borderRadius: 4,
  },
  code_block: {
    backgroundColor: colors.surfaceElevated,
    color: colors.text,
    padding: 12,
    borderRadius: 8,
    fontFamily: "Menlo",
  },
  fence: {
    backgroundColor: colors.surfaceElevated,
    color: colors.text,
    padding: 12,
    borderRadius: 8,
    fontFamily: "Menlo",
  },
  heading1: {
    color: colors.text,
    fontSize: fontSize.xl,
    fontWeight: "700",
    marginVertical: 8,
  },
  heading2: {
    color: colors.text,
    fontSize: fontSize.lg,
    fontWeight: "600",
    marginVertical: 6,
  },
  heading3: {
    color: colors.text,
    fontSize: fontSize.md,
    fontWeight: "600",
    marginVertical: 4,
  },
  bullet_list_icon: { color: colors.primary },
  link: { color: colors.primary },
  blockquote: {
    backgroundColor: colors.surfaceElevated,
    borderLeftColor: colors.primary,
    borderLeftWidth: 3,
    paddingLeft: 12,
  },
};

function MessageBubble({ message, onConnect }) {
  const [reported, setReported] = React.useState(false);
  const isUser = message.role === "user";
  const hasTimeline =
    !isUser &&
    ((Array.isArray(message.plan?.items) && message.plan.items.length > 0) ||
      (Array.isArray(message.steps) && message.steps.length > 0));
  return (
    <View
      style={{
        flexDirection: "row",
        gap: 10,
        justifyContent: isUser ? "flex-end" : "flex-start",
      }}
    >
      {!isUser && (
        <View
          style={{
            height: 30,
            width: 30,
            borderRadius: 8,
            backgroundColor: colors.text,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Image
            source={require("../../assets/logo.png")}
            style={{
              width: 36,
              height: 36,
              resizeMode: "contain",
              marginRight: 10,
            }}
          />
        </View>
      )}
      <View
        style={{
          maxWidth: "85%",
          ...(isUser
            ? {
                backgroundColor: colors.primaryDim,
                borderColor: colors.primary + "40",
                borderWidth: 1,
                borderRadius: 14,
                borderTopRightRadius: 4,
                padding: 12,
              }
            : { padding: 4 }),
          // A reply with a Workspace timeline takes the full row so the timeline is readable.
          ...(hasTimeline ? { flex: 1 } : null),
        }}
      >
        {message.attachments && message.attachments.length > 0 && (
          <View
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              gap: 6,
              marginBottom: 8,
            }}
          >
            {message.attachments.map((att, idx) => (
              <Image
                key={idx}
                source={{ uri: att.url }}
                style={{
                  width: 140,
                  height: 100,
                  borderRadius: 8,
                  borderWidth: 1,
                  borderColor: colors.border,
                }}
              />
            ))}
          </View>
        )}
        {hasTimeline && (
          <WorkspaceTimeline plan={message.plan} steps={message.steps} onConnect={onConnect} />
        )}
        <Markdown style={mdStyles} rules={markdownRules}>
          {typeof message.content === "string" ? message.content : ""}
        </Markdown>

        {!isUser && message.model && (
          <>
            <Text
              style={{
                color: colors.textDim,
                fontSize: 10,
                marginTop: 4,
                paddingLeft: 4,
              }}
            >
              {message.model}
            </Text>
            <ReportButton contentType="chat" contentRef={message.id} contentPreview={message.content} />
          </>
        )}
      </View>
    </View>
  );
}
