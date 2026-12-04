import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  Modal,
  RefreshControl,
  Alert,
  ActivityIndicator,
  Share,
  Switch,
  BackHandler,
  KeyboardAvoidingView,
  Platform,
} from "react-native";
import * as WebBrowser from "expo-web-browser";
import * as Clipboard from "expo-clipboard";
import {
  ArrowLeft,
  Check,
  Code2,
  Copy,
  ExternalLink,
  LayoutTemplate,
  Link2,
  Share2,
  Trash2,
  Wand2,
} from "lucide-react-native";
import { useFocusEffect } from "@react-navigation/native";
import api from "../api";
import ScreenHeader from "../components/ScreenHeader";
import { Card, Button, Input, Label } from "../components/UI";
import { colors, spacing, fontSize, radii } from "../theme";
import ReportButton from "../components/ReportButton";
import { connectWithOAuth } from "../services/connectorOAuth";

/**
 * Code Builder, at parity with apps/web/src/pages/Builder.jsx where a phone allows it:
 *  - projects (static single-page and dynamic React), templates, refine with AI
 *  - share link (POST /builder/projects/{id}/share)
 *  - push to GitHub with a connected account (OAuth, no personal access token)
 *
 * Not possible on mobile: the web bundles dynamic (React) projects in the browser
 * with esbuild and sends that HTML when sharing. There is no bundler here, so
 * preview and share links for React projects are created in the web app; their
 * files, refine and GitHub push all work.
 */

const KINDS = [
  { key: "static", label: "Static page", hint: "One self-contained page you can preview and share from here." },
  { key: "react", label: "React app", hint: "A multi-file React project. Preview and share links for it are created in the web app." },
];

const asList = (v) => (Array.isArray(v) ? v : []);
const kindOf = (project) => (project?.kind === "react" ? "react" : "static");

export function getApiError(e, fallback = "Something went wrong.") {
  const detail = e?.response?.data?.detail;
  if (typeof detail === "string" && detail.trim()) return detail;
  if (Array.isArray(detail) && detail[0]?.msg) return String(detail[0].msg);
  if (detail && typeof detail === "object" && detail.message) {
    return detail.resets_at
      ? `${detail.message}\n\nResets at: ${new Date(detail.resets_at).toLocaleString()}`
      : String(detail.message);
  }
  return e?.response?.data?.message || (!e?.response && e?.message) || fallback;
}

/** "My Cool App!" -> "my-cool-app" (same rule as the web GitHub dialog). */
export function repoSlug(name) {
  return (
    String(name || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "iema-project"
  );
}

export default function BuilderScreen({ navigation }) {
  const [projects, setProjects] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [loadError, setLoadError] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [active, setActive] = useState(null);
  const [opening, setOpening] = useState(null); // project id / template slug being opened
  const [refreshing, setRefreshing] = useState(false);

  useFocusEffect(
    useCallback(() => {
      const onBackPress = () => {
        if (active) {
          setActive(null);
          return true; // We handled the back press.
        }
        return false; // Let React Navigation go back normally.
      };
      const subscription = BackHandler.addEventListener("hardwareBackPress", onBackPress);
      return () => subscription.remove();
    }, [active])
  );

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const { data } = await api.get("/builder/projects");
      setProjects(asList(data?.items).filter((p) => p && p.id));
      setLoadError(null);
    } catch (e) {
      setLoadError(getApiError(e, "Could not load your projects."));
    } finally {
      setRefreshing(false);
      setLoaded(true);
    }
    // Templates are a bonus: the screen works without them.
    try {
      const { data } = await api.get("/builder/templates");
      setTemplates(asList(data?.items).filter((t) => t && t.slug));
    } catch {
      setTemplates([]);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const openProject = async (id) => {
    if (opening) return;
    setOpening(id);
    try {
      const { data } = await api.get(`/builder/projects/${id}`);
      if (!data || !data.id) throw new Error("Project not found");
      setActive({ ...data, files: asList(data.files) });
    } catch (e) {
      Alert.alert("Could not open project", getApiError(e));
    } finally {
      setOpening(null);
    }
  };

  const cloneTemplate = async (tpl) => {
    if (opening) return;
    setOpening(`tpl:${tpl.slug}`);
    try {
      const { data } = await api.post(`/builder/templates/${encodeURIComponent(tpl.slug)}/use`);
      const project = data?.project;
      if (!project?.id) throw new Error("The template could not be copied.");
      setProjects((prev) => [project, ...prev.filter((p) => p.id !== project.id)]);
      setActive({ ...project, files: asList(project.files) });
      load();
    } catch (e) {
      Alert.alert("Could not use template", getApiError(e));
    } finally {
      setOpening(null);
    }
  };

  const confirmDelete = (project) => {
    Alert.alert("Delete this project?", `"${project.name || "Untitled"}" will be removed. This cannot be undone.`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          try {
            await api.delete(`/builder/projects/${project.id}`);
            setProjects((prev) => prev.filter((x) => x.id !== project.id));
            if (active?.id === project.id) setActive(null);
          } catch (e) {
            Alert.alert("Could not delete project", getApiError(e));
          }
        },
      },
    ]);
  };

  if (active) {
    return (
      <ProjectDetail
        project={active}
        navigation={navigation}
        onBack={() => setActive(null)}
        onChange={(patch) => setActive((prev) => (prev ? { ...prev, ...patch } : prev))}
        onRefined={load}
      />
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }} testID="builder-screen">
      <ScreenHeader title="Code Builder" navigation={navigation} />
      <ScrollView
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={load} tintColor={colors.primary} />}
        contentContainerStyle={{ padding: spacing.md, gap: spacing.md }}
      >
        <Button title="+ New Project" onPress={() => setShowCreate(true)} testID="builder-mobile-new-btn" />

        {!loaded && <ActivityIndicator color={colors.primary} style={{ marginTop: spacing.xl }} />}

        {!!loadError && (
          <Card testID="builder-mobile-error">
            <Text style={{ color: colors.text, fontSize: fontSize.md, fontWeight: "600" }}>Could not load your projects</Text>
            <Text style={{ color: colors.textMuted, fontSize: fontSize.sm, marginTop: 4 }}>{loadError}</Text>
            <Button title="Try again" variant="outline" onPress={load} style={{ marginTop: spacing.md }} />
          </Card>
        )}

        {loaded && !loadError && projects.length === 0 && (
          <Card>
            <Text style={{ color: colors.textDim, fontSize: fontSize.sm, textAlign: "center" }}>
              No projects yet. Describe an app and IEMA.ai builds it, or start from a template below. Your projects
              always stay here.
            </Text>
          </Card>
        )}

        {projects.map((p) => (
          <Card key={p.id}>
            <TouchableOpacity onPress={() => openProject(p.id)} disabled={!!opening} testID={`builder-mobile-project-${p.id}`}>
              <View style={{ flexDirection: "row", alignItems: "center" }}>
                {opening === p.id ? (
                  <ActivityIndicator color={colors.primary} size="small" />
                ) : (
                  <Code2 color={colors.primary} size={18} />
                )}
                <View style={{ flex: 1, marginLeft: 10 }}>
                  <Text style={{ color: colors.text, fontSize: fontSize.md, fontWeight: "600" }} numberOfLines={1}>
                    {p.name || "Untitled project"}
                  </Text>
                  {!!p.description && (
                    <Text style={{ color: colors.textDim, fontSize: fontSize.xs, marginTop: 3 }} numberOfLines={2}>
                      {String(p.description)}
                    </Text>
                  )}
                  <Text style={{ color: colors.primary, fontSize: fontSize.xs, marginTop: 8 }}>
                    {kindOf(p) === "react" ? "React app" : "Static page"} · {Number(p.file_count) || 0} file(s)
                  </Text>
                </View>
                <TouchableOpacity onPress={() => confirmDelete(p)} hitSlop={10} testID={`builder-mobile-delete-${p.id}`}>
                  <Trash2 color={colors.textDim} size={16} />
                </TouchableOpacity>
              </View>
            </TouchableOpacity>
          </Card>
        ))}

        {templates.length > 0 && (
          <>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: spacing.sm }}>
              <LayoutTemplate color={colors.primary} size={16} />
              <Text style={{ color: colors.text, fontSize: fontSize.lg, fontWeight: "600" }}>Start from a template</Text>
            </View>
            <Text style={{ color: colors.textMuted, fontSize: fontSize.sm, marginTop: -6 }}>
              Ready-made projects. Using one is free; refine it to make it yours.
            </Text>
            {templates.map((t) => (
              <Card key={t.slug} testID={`builder-mobile-template-${t.slug}`}>
                <Text style={{ color: colors.text, fontSize: fontSize.md, fontWeight: "600" }} numberOfLines={1}>
                  {t.name || t.slug}
                </Text>
                {!!t.description && (
                  <Text style={{ color: colors.textDim, fontSize: fontSize.xs, marginTop: 3 }} numberOfLines={3}>
                    {String(t.description)}
                  </Text>
                )}
                <Button
                  title="Use this template"
                  variant="outline"
                  onPress={() => cloneTemplate(t)}
                  loading={opening === `tpl:${t.slug}`}
                  disabled={!!opening && opening !== `tpl:${t.slug}`}
                  style={{ marginTop: spacing.md }}
                  testID={`builder-mobile-template-use-${t.slug}`}
                />
              </Card>
            ))}
          </>
        )}
      </ScrollView>
      <CreateModal
        visible={showCreate}
        onClose={() => setShowCreate(false)}
        onCreated={(project) => {
          setProjects((prev) => [project, ...prev.filter((p) => p.id !== project.id)]);
          setShowCreate(false);
          setActive({ ...project, files: asList(project.files) });
          load();
        }}
      />
    </View>
  );
}

function ProjectDetail({ project, navigation, onBack, onChange, onRefined }) {
  const [refineText, setRefineText] = useState("");
  const [refining, setRefining] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [shareUrl, setShareUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef(null);
  useEffect(() => () => clearTimeout(copiedTimer.current), []);
  const isReact = kindOf(project) === "react";
  const files = asList(project.files);

  const createShare = async ({ open = false } = {}) => {
    if (sharing || isReact) return;
    setSharing(true);
    try {
      const { data } = await api.post(`/builder/projects/${project.id}/share`, {});
      const url = typeof data?.share_url === "string" ? data.share_url : "";
      if (!/^https?:\/\//i.test(url)) throw new Error("No share link was returned.");
      setShareUrl(url);
      if (open) await WebBrowser.openBrowserAsync(url, { controlsColor: colors.primary, toolbarColor: colors.bg });
    } catch (e) {
      Alert.alert("Could not create share link", getApiError(e));
    } finally {
      setSharing(false);
    }
  };

  const copyShare = async () => {
    try {
      await Clipboard.setStringAsync(shareUrl);
      setCopied(true);
      clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(false), 1500);
    } catch {
      Alert.alert("Could not copy", "Long-press the link to copy it instead.");
    }
  };

  const refine = async () => {
    const instruction = refineText.trim();
    if (instruction.length < 3 || refining) return;
    setRefining(true);
    try {
      const { data } = await api.post(`/builder/projects/${project.id}/refine`, { instruction });
      onChange({ files: asList(data?.files), updated_at: new Date().toISOString() });
      setRefineText("");
      setShareUrl(""); // the old link shows the old build until it is shared again
      onRefined?.();
    } catch (e) {
      Alert.alert("Refine failed", getApiError(e));
    } finally {
      setRefining(false);
    }
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      style={{ flex: 1, backgroundColor: colors.bg }}
      testID="builder-project-screen"
    >
      <ScreenHeader title={project.name || "Project"} navigation={navigation} />
      <ScrollView contentContainerStyle={{ padding: spacing.md, gap: spacing.md }} keyboardShouldPersistTaps="handled">
        <TouchableOpacity onPress={onBack} style={{ flexDirection: "row", alignItems: "center", gap: 6 }} testID="builder-mobile-back">
          <ArrowLeft color={colors.textMuted} size={16} />
          <Text style={{ color: colors.textMuted, fontSize: fontSize.sm }}>All projects</Text>
        </TouchableOpacity>

        <Card>
          <Text style={{ color: colors.primary, fontSize: fontSize.sm, fontWeight: "600" }}>
            {isReact ? "React app" : "Static page"} · {files.length} file{files.length === 1 ? "" : "s"}
          </Text>
          {!!project.description && (
            <Text style={{ color: colors.text, fontSize: fontSize.md, marginTop: 6 }}>{String(project.description)}</Text>
          )}
        </Card>

        {/* Preview + share link */}
        <Card testID="builder-mobile-share-card">
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Share2 color={colors.primary} size={16} />
            <Text style={sectionTitle}>Preview and share</Text>
          </View>
          {isReact ? (
            <Text style={{ color: colors.textMuted, fontSize: fontSize.sm, marginTop: 6 }} testID="builder-mobile-share-unavailable">
              React projects are bundled in the browser, so their live preview and share link are created in the web
              app (iema.ai, Dynamic Builder). You can still refine this project and push it to GitHub from here.
            </Text>
          ) : (
            <>
              <Text style={{ color: colors.textMuted, fontSize: fontSize.sm, marginTop: 6 }}>
                Publishes the current build at a public link that works for 7 days.
              </Text>
              <View style={{ flexDirection: "row", gap: 8, marginTop: spacing.md }}>
                <Button
                  title="Open preview"
                  onPress={() => createShare({ open: true })}
                  loading={sharing}
                  disabled={files.length === 0}
                  style={{ flex: 1 }}
                  testID="builder-mobile-share-btn"
                />
                <Button
                  title={shareUrl ? "Refresh link" : "Get share link"}
                  variant="outline"
                  onPress={() => createShare()}
                  disabled={sharing || files.length === 0}
                  style={{ flex: 1 }}
                  testID="builder-mobile-share-link-btn"
                />
              </View>
              {!!shareUrl && (
                <View style={resultBox} testID="builder-mobile-share-url">
                  <Text style={{ color: colors.textMuted, fontSize: fontSize.xs }}>Public link (7 days)</Text>
                  <Text style={{ color: colors.primary, fontSize: fontSize.sm, marginTop: 2 }} numberOfLines={2} selectable>
                    {shareUrl.split("?")[0]}
                  </Text>
                  <View style={{ flexDirection: "row", gap: spacing.lg, marginTop: spacing.sm }}>
                    <IconAction Icon={copied ? Check : Copy} label={copied ? "Copied" : "Copy"} onPress={copyShare} testID="builder-mobile-share-copy" />
                    <IconAction Icon={Share2} label="Share" onPress={() => Share.share({ message: shareUrl }).catch(() => {})} />
                    <IconAction
                      Icon={ExternalLink}
                      label="Open"
                      onPress={() => WebBrowser.openBrowserAsync(shareUrl, { controlsColor: colors.primary, toolbarColor: colors.bg }).catch(() => {})}
                    />
                  </View>
                </View>
              )}
            </>
          )}
        </Card>

        {/* Refine */}
        <Card>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 8 }}>
            <Wand2 color={colors.primary} size={16} />
            <Text style={sectionTitle}>Refine with AI</Text>
          </View>
          <Input
            value={refineText}
            onChangeText={setRefineText}
            placeholder="e.g. Add a dark mode toggle in the top-right"
            editable={!refining}
            multiline
            testID="builder-mobile-refine-input"
          />
          <Button
            title="Refine"
            onPress={refine}
            loading={refining}
            disabled={refineText.trim().length < 3}
            style={{ marginTop: spacing.sm }}
            testID="builder-mobile-refine-btn"
          />
          {refining && (
            <Text style={{ color: colors.textDim, fontSize: fontSize.xs, marginTop: 6 }}>
              Rewriting your project. This can take up to a minute.
            </Text>
          )}
        </Card>

        <GithubCard project={project} />

        {/* Files */}
        {files.length === 0 ? (
          <Card>
            <Text style={{ color: colors.textDim, textAlign: "center" }}>This project has no files yet.</Text>
            <Text style={{ color: colors.textDim, textAlign: "center", marginTop: 8 }}>
              Use Refine above to generate them.
            </Text>
          </Card>
        ) : (
          files.map((f, i) => <FileCard key={`${f?.path || "file"}-${i}`} file={f} />)
        )}

        <Card>
          <ReportButton contentType="builder" contentRef={project.id} contentPreview={project.description} />
        </Card>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

/**
 * Push to GitHub with the account connected through OAuth (the same connection
 * as the Connectors feature). No personal access token anywhere.
 */
function GithubCard({ project }) {
  const [status, setStatus] = useState({ loading: true, connected: false, login: "", error: false });
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState(null);
  // Default to the repository this project was last pushed to, else a slug of its name.
  const [repo, setRepo] = useState(() =>
    (typeof project.github?.repo === "string" && project.github.repo) || repoSlug(project.name));
  const [isPrivate, setIsPrivate] = useState(true);
  const [commit, setCommit] = useState("");
  const [pushing, setPushing] = useState(false);
  const [result, setResult] = useState(null);

  const loadStatus = useCallback(async () => {
    setStatus((s) => ({ ...s, loading: true, error: false }));
    try {
      const { data } = await api.get("/builder/github/status");
      setStatus({ loading: false, connected: !!data?.connected, login: typeof data?.login === "string" ? data.login : "", error: false });
    } catch {
      setStatus({ loading: false, connected: false, login: "", error: true });
    }
  }, []);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  const connect = async () => {
    if (connecting) return;
    setConnecting(true);
    setConnectError(null);
    try {
      // Same helper as the Connectors screen: resolves to connected / cancelled, throws on failure.
      // If the browser was closed but the connection went through anyway, loadStatus picks it up.
      await connectWithOAuth({ id: "github", auth_type: "oauth2" });
      loadStatus();
    } catch (e) {
      setConnectError(e?.response?.data?.detail || e?.message || "GitHub connection failed.");
    } finally {
      setConnecting(false);
    }
  };

  const push = async () => {
    const name = repo.trim();
    if (!name || pushing) return;
    setPushing(true);
    setResult(null);
    try {
      const { data } = await api.post(`/builder/projects/${project.id}/github/push`, {
        repo: name,
        commit_message: commit.trim() || null,
        private: isPrivate,
      });
      setResult(data && typeof data === "object" ? data : {});
    } catch (e) {
      const message = getApiError(e, "Push failed.");
      Alert.alert("Push failed", message);
      // The token was revoked on GitHub's side: show Connect again.
      if (/connect your github|reconnect github/i.test(message)) loadStatus();
    } finally {
      setPushing(false);
    }
  };

  const disconnect = () => {
    Alert.alert("Disconnect GitHub?", "IEMA.ai will lose access to your GitHub account. You can connect it again at any time.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Disconnect",
        style: "destructive",
        onPress: async () => {
          try {
            await api.delete("/builder/github/disconnect");
            setResult(null);
            setStatus({ loading: false, connected: false, login: "", error: false });
          } catch (e) {
            Alert.alert("Could not disconnect", getApiError(e));
          }
        },
      },
    ]);
  };

  const pushed = asList(result?.pushed);
  const errors = asList(result?.errors);

  return (
    <Card testID="builder-mobile-github-card">
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Link2 color={colors.primary} size={16} />
        <Text style={sectionTitle}>Push to GitHub</Text>
      </View>

      {status.loading ? (
        <ActivityIndicator color={colors.primary} style={{ marginTop: spacing.md, alignSelf: "flex-start" }} />
      ) : !status.connected ? (
        <>
          <Text style={{ color: colors.textMuted, fontSize: fontSize.sm, marginTop: 6 }}>
            {status.error
              ? "Could not check your GitHub connection."
              : "Connect your GitHub account with one tap. No tokens to copy."}
          </Text>
          {!!connectError && (
            <Text style={{ color: colors.destructive, fontSize: fontSize.sm, marginTop: 6 }} testID="builder-mobile-github-error">
              {connectError}
            </Text>
          )}
          <Button
            title="Connect GitHub"
            onPress={connect}
            loading={connecting}
            style={{ marginTop: spacing.md }}
            testID="builder-mobile-github-connect"
          />
          {status.error && (
            <Button title="Check again" variant="outline" onPress={loadStatus} style={{ marginTop: spacing.sm }} />
          )}
        </>
      ) : (
        <>
          <Text style={{ color: colors.textMuted, fontSize: fontSize.sm, marginTop: 6 }} testID="builder-mobile-github-connected">
            Connected{status.login ? ` as @${status.login}` : ""}. Pick a repository name; it is created if it does not exist.
          </Text>
          <View style={{ marginTop: spacing.md }}>
            <Label>{status.login ? `Repository (${status.login} / name, or owner/name)` : "Repository name"}</Label>
            <Input value={repo} onChangeText={setRepo} placeholder="repository-name" editable={!pushing} testID="builder-mobile-github-repo" />
          </View>
          <View style={{ marginTop: spacing.sm }}>
            <Label>Commit message (optional)</Label>
            <Input
              value={commit}
              onChangeText={setCommit}
              placeholder="Generated from your changes when left empty"
              autoCapitalize="sentences"
              editable={!pushing}
              testID="builder-mobile-github-commit"
            />
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: spacing.md }}>
            <Text style={{ color: colors.textMuted, fontSize: fontSize.sm, flex: 1 }}>Private repository (when created)</Text>
            <Switch
              value={isPrivate}
              onValueChange={setIsPrivate}
              disabled={pushing}
              trackColor={{ true: colors.primary, false: colors.borderStrong }}
              thumbColor="#fff"
              testID="builder-mobile-github-private"
            />
          </View>
          <Button
            title="Push"
            onPress={push}
            loading={pushing}
            disabled={!repo.trim()}
            style={{ marginTop: spacing.md }}
            testID="builder-mobile-github-push"
          />

          {!!result && (
            <View style={resultBox} testID="builder-mobile-github-result">
              <Text style={{ color: colors.text, fontSize: fontSize.sm }}>
                {result.unchanged
                  ? "Already up to date. Nothing new to push."
                  : `${result.created ? "Repository created. " : ""}Pushed ${pushed.length} file${pushed.length === 1 ? "" : "s"} in one commit.`}
              </Text>
              {!!result.commit_message && (
                <Text style={{ color: colors.textMuted, fontSize: fontSize.xs, marginTop: 4 }}>Commit: {String(result.commit_message)}</Text>
              )}
              {errors.length > 0 && (
                <Text style={{ color: colors.destructive, fontSize: fontSize.xs, marginTop: 4 }}>
                  {errors.length} file{errors.length === 1 ? "" : "s"} could not be pushed.
                </Text>
              )}
              {typeof result.repo_url === "string" && /^https:\/\//i.test(result.repo_url) && (
                <TouchableOpacity
                  onPress={() => WebBrowser.openBrowserAsync(result.repo_url, { controlsColor: colors.primary, toolbarColor: colors.bg }).catch(() => {})}
                  style={{ marginTop: 6 }}
                >
                  <Text style={{ color: colors.primary, fontSize: fontSize.sm }}>{result.repo_url}</Text>
                </TouchableOpacity>
              )}
            </View>
          )}

          <TouchableOpacity onPress={disconnect} style={{ marginTop: spacing.md, alignSelf: "flex-start" }} testID="builder-mobile-github-disconnect">
            <Text style={{ color: colors.textDim, fontSize: fontSize.xs, textDecorationLine: "underline" }}>Disconnect GitHub</Text>
          </TouchableOpacity>
        </>
      )}
    </Card>
  );
}

function FileCard({ file }) {
  const [expanded, setExpanded] = useState(false);
  const content = typeof file?.content === "string" ? file.content : "";
  const long = content.split("\n").length > 20 || content.length > 1200;
  return (
    <Card>
      <Text style={{ color: colors.primary, fontSize: fontSize.sm, fontWeight: "500" }}>{file?.path || "untitled"}</Text>
      <Text
        style={{ color: colors.textDim, fontSize: fontSize.xs, fontFamily: "Menlo", marginTop: 6, lineHeight: 16 }}
        numberOfLines={expanded ? undefined : 20}
      >
        {expanded ? content.slice(0, 60000) : content.slice(0, 4000)}
      </Text>
      {long && (
        <TouchableOpacity onPress={() => setExpanded((v) => !v)} style={{ marginTop: 8 }}>
          <Text style={{ color: colors.textMuted, fontSize: fontSize.xs }}>{expanded ? "Show less" : "Show the whole file"}</Text>
        </TouchableOpacity>
      )}
    </Card>
  );
}

function IconAction({ Icon, label, onPress, testID }) {
  return (
    <TouchableOpacity onPress={onPress} style={{ flexDirection: "row", alignItems: "center", gap: 5 }} hitSlop={8} testID={testID}>
      <Icon color={colors.textMuted} size={14} />
      <Text style={{ color: colors.textMuted, fontSize: fontSize.sm }}>{label}</Text>
    </TouchableOpacity>
  );
}

function CreateModal({ visible, onClose, onCreated }) {
  const [prompt, setPrompt] = useState("");
  const [kind, setKind] = useState("static");
  const [busy, setBusy] = useState(false);
  const selected = KINDS.find((k) => k.key === kind) || KINDS[0];

  const submit = async () => {
    if (prompt.trim().length < 8 || busy) return;
    setBusy(true);
    try {
      const { data } = await api.post("/builder/projects", { prompt: prompt.trim(), kind }, { timeout: 180000 });
      if (!data?.project?.id) throw new Error("The project could not be created.");
      setPrompt("");
      onCreated(data.project);
    } catch (e) {
      Alert.alert("Could not create project", getApiError(e, "Please try again."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={busy ? undefined : onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.6)" }}
      >
        <View
          style={{
            backgroundColor: colors.surface,
            padding: spacing.lg,
            borderTopLeftRadius: 20,
            borderTopRightRadius: 20,
            gap: 10,
          }}
        >
          <Text style={{ color: colors.text, fontSize: fontSize.lg, fontWeight: "600" }}>New Project</Text>
          <Text style={{ color: colors.textDim, fontSize: fontSize.xs }}>
            Describe what to build. Repeat prompts are free.
          </Text>
          <View style={{ flexDirection: "row", gap: 8 }}>
            {KINDS.map((k) => (
              <TouchableOpacity
                key={k.key}
                onPress={() => setKind(k.key)}
                disabled={busy}
                testID={`builder-mobile-kind-${k.key}`}
                style={{
                  flex: 1,
                  paddingVertical: 10,
                  borderRadius: radii.md,
                  borderWidth: 1,
                  alignItems: "center",
                  borderColor: kind === k.key ? colors.primary : colors.border,
                  backgroundColor: kind === k.key ? colors.primaryDim : "transparent",
                }}
              >
                <Text style={{ color: kind === k.key ? colors.primary : colors.textMuted, fontSize: fontSize.sm, fontWeight: "500" }}>
                  {k.label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
          <Text style={{ color: colors.textDim, fontSize: fontSize.xs }}>{selected.hint}</Text>
          <Input
            value={prompt}
            onChangeText={setPrompt}
            multiline
            editable={!busy}
            placeholder={
              kind === "react"
                ? "e.g. A kanban board with three columns, add/edit cards, and move them between columns"
                : "e.g. A landing page for a plant-based food startup with hero, features and an email signup form"
            }
            autoCapitalize="sentences"
            style={{ minHeight: 120, textAlignVertical: "top", paddingTop: 10 }}
            testID="builder-mobile-create-prompt"
          />
          {busy && (
            <Text style={{ color: colors.textDim, fontSize: fontSize.xs }}>
              Generating your project. This can take up to a minute.
            </Text>
          )}
          <View style={{ flexDirection: "row", gap: 8, marginTop: 8 }}>
            <Button title="Cancel" onPress={onClose} variant="outline" disabled={busy} style={{ flex: 1 }} />
            <Button
              title="Generate"
              onPress={submit}
              loading={busy}
              disabled={prompt.trim().length < 8}
              style={{ flex: 1 }}
              testID="builder-mobile-create-submit"
            />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const sectionTitle = { color: colors.text, fontSize: fontSize.md, fontWeight: "600" };
const resultBox = {
  marginTop: spacing.md,
  borderWidth: 1,
  borderColor: colors.primary + "40",
  backgroundColor: colors.primaryDim,
  borderRadius: radii.md,
  padding: spacing.md,
};
