import React, { useEffect, useState } from "react";
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  Linking,
} from "react-native";
import {
  Briefcase,
  MapPin,
  IndianRupee,
  GraduationCap,
  ExternalLink,
  Users,
  MessagesSquare,
  ChevronRight,
} from "lucide-react-native";
import api from "../api";
import ScreenHeader from "../components/ScreenHeader";
import { Card, Button, Input, Label } from "../components/UI";
import { colors, spacing, fontSize, radii } from "../theme";
import Markdown from "react-native-markdown-display";
import ReportButton from "../components/ReportButton";
import { mdStyles } from "../components/Extras";
import { PipelineContent } from "./CareerPipelineScreen";
import { errorDetail, isOutOfCredits } from "../apiError";

export default function CareerScreen({ navigation }) {
  const [tab, setTab] = useState("jobs");
  return (
    <View
      style={{ flex: 1, backgroundColor: colors.bg }}
      testID="career-screen"
    >
      <ScreenHeader title="Career Intelligence" navigation={navigation} />
      <View
        style={{
          flexDirection: "row",
          paddingHorizontal: spacing.md,
          paddingTop: spacing.md,
          gap: 8,
        }}
      >
        <TabBtn
          label="Jobs"
          Icon={Briefcase}
          active={tab === "jobs"}
          onPress={() => setTab("jobs")}
        />
        <TabBtn
          label="Learning Path"
          Icon={GraduationCap}
          active={tab === "path"}
          onPress={() => setTab("path")}
        />
        <TabBtn
          label="Pipeline"
          Icon={Users}
          active={tab === "pipeline"}
          onPress={() => setTab("pipeline")}
          testID="career-tab-pipeline"
        />
      </View>
      <ScrollView
        contentContainerStyle={{ padding: spacing.md, gap: spacing.md }}
        keyboardShouldPersistTaps="handled"
      >
        {tab === "jobs" ? <Jobs /> : null}
        {tab === "path" ? <Path /> : null}
        {tab === "pipeline" ? <PipelineContent navigation={navigation} /> : null}
        <RecentMockInterviews navigation={navigation} />
      </ScrollView>
    </View>
  );
}

const INTERVIEW_ACTIVE = ["created", "technical_in_progress", "behavioral_in_progress"];
const INTERVIEW_STATUS_LABEL = {
  created: "Starting",
  technical_in_progress: "Technical round",
  behavioral_in_progress: "Behavioral round",
  completed: "Completed",
  terminated_violations: "Ended (proctoring)",
  terminated_error: "Ended (error)",
  abandoned: "Abandoned",
  expired: "Expired",
};

// Same strip the web Career page ends with: the last few mock interviews,
// each opening its live session or its report.
function RecentMockInterviews({ navigation }) {
  const [sessions, setSessions] = useState([]);

  useEffect(() => {
    let alive = true;
    api
      .get("/interview/sessions", { params: { limit: 3 } })
      .then((r) => {
        const items = r?.data?.items;
        if (alive && Array.isArray(items)) setSessions(items.filter((s) => s && s.id != null));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  if (sessions.length === 0) return null;

  const open = (s) =>
    navigation.navigate("Mock Interviews", {
      screen: INTERVIEW_ACTIVE.includes(s.status) ? "InterviewSession" : "InterviewReport",
      params: { sessionId: s.id },
    });

  return (
    <Card testID="career-recent-interviews">
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 8 }}>
        <MessagesSquare color={colors.primary} size={15} />
        <Text style={{ color: colors.text, fontSize: fontSize.sm, fontWeight: "600", flex: 1 }}>
          Recent Mock Interviews
        </Text>
        <TouchableOpacity onPress={() => navigation.navigate("Mock Interviews")}>
          <Text style={{ color: colors.primary, fontSize: fontSize.xs }}>View all</Text>
        </TouchableOpacity>
      </View>
      {sessions.map((s, i) => {
        const date = new Date(s.created_at);
        return (
          <TouchableOpacity
            key={s.id}
            onPress={() => open(s)}
            testID={`career-recent-interview-${s.id}`}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              paddingVertical: 10,
              borderTopWidth: i === 0 ? 0 : 1,
              borderColor: colors.border,
            }}
          >
            <View style={{ flex: 1 }}>
              <Text style={{ color: colors.text, fontSize: fontSize.sm }} numberOfLines={1}>
                {typeof s.topic === "string" ? s.topic.replace(/_/g, " ") : "Interview"}
              </Text>
              <Text style={{ color: colors.textDim, fontSize: fontSize.xs }}>
                {INTERVIEW_STATUS_LABEL[s.status] || String(s.status || "")}
                {Number.isNaN(date.getTime()) ? "" : ` · ${date.toLocaleDateString()}`}
              </Text>
            </View>
            <ChevronRight color={colors.textDim} size={16} />
          </TouchableOpacity>
        );
      })}
    </Card>
  );
}

function TabBtn({ label, Icon, active, onPress, testID }) {
  return (
    <TouchableOpacity
      onPress={onPress}
      testID={testID}
      style={{
        flex: 1,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        paddingVertical: 10,
        borderRadius: radii.md,
        borderWidth: 1,
        borderColor: active ? colors.primary : colors.border,
        backgroundColor: active ? colors.primaryDim : "transparent",
      }}
    >
      <Icon color={active ? colors.primary : colors.textMuted} size={14} />
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        style={{
          color: active ? colors.primary : colors.textMuted,
          fontSize: fontSize.sm,
          fontWeight: "500",
          flexShrink: 1,
        }}
      >
        {label}
      </Text>
    </TouchableOpacity>
  );
}

function Jobs() {
  const [query, setQuery] = useState("python developer");
  const [loc, setLoc] = useState("Bengaluru");
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [source, setSource] = useState("");
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState("");

  const run = async () => {
    if (!query.trim()) {
      setError("Enter a role or skill");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const { data } = await api.post("/career/jobs", {
        query,
        location: loc,
        page: 1,
      });
      setItems(Array.isArray(data?.results) ? data.results : []);
      setSource(data?.source || "");
      setSearched(true);
    } catch (e) {
      if (!isOutOfCredits(e)) setError(errorDetail(e, "Search failed"));
    } finally {
      setLoading(false);
    }
  };
  return (
    <>
      <Card>
        <Label>Role or skill</Label>
        <Input
          value={query}
          onChangeText={setQuery}
          placeholder="e.g. React developer"
        />
        <Label>Location</Label>
        <Input value={loc} onChangeText={setLoc} placeholder="City" />
        <Button
          title="Search Jobs"
          onPress={run}
          loading={loading}
          style={{ marginTop: spacing.md }}
          testID="career-jobs-search-btn"
        />
      </Card>
      {error ? (
        <Text style={{ color: colors.destructive, fontSize: fontSize.sm }} testID="career-jobs-error">
          {error}
        </Text>
      ) : null}
      {source === "mock" ? (
        <Text style={{ color: colors.warning, fontSize: fontSize.xs }}>
          Showing sample listings. Live listings are not configured on this server yet.
        </Text>
      ) : null}
      {!loading && !error && items.length === 0 ? (
        <Text style={{ color: colors.textMuted, fontSize: fontSize.sm, textAlign: "center", paddingVertical: 16 }}>
          {searched ? "No jobs found. Try a different role or city." : "Search to see jobs."}
        </Text>
      ) : null}
      {items.map((j, idx) => (
        <TouchableOpacity
          key={j?.id ?? idx}
          onPress={() => j.url && Linking.openURL(j.url)}
        >
          <Card>
            <View
              style={{ flexDirection: "row", justifyContent: "space-between" }}
            >
              <View style={{ flex: 1 }}>
                <Text
                  style={{
                    color: colors.text,
                    fontSize: fontSize.md,
                    fontWeight: "500",
                  }}
                  numberOfLines={1}
                >
                  {j.title}
                </Text>
                <Text
                  style={{ color: colors.textMuted, fontSize: fontSize.sm }}
                >
                  {j.company}
                </Text>
              </View>
              <ExternalLink color={colors.textMuted} size={14} />
            </View>
            <View style={{ flexDirection: "row", gap: 12, marginTop: 6 }}>
              {j.location ? <Row Icon={MapPin} text={j.location} /> : null}
              {j.salary_min ? (
                <Row
                  Icon={IndianRupee}
                  text={`${Math.round(j.salary_min / 100000)}–${Math.round(
                    (j.salary_max || j.salary_min) / 100000
                  )} LPA`}
                />
              ) : null}
            </View>
            <Text
              style={{
                color: colors.textDim,
                fontSize: fontSize.xs,
                marginTop: 8,
              }}
              numberOfLines={3}
            >
              {j.description}
            </Text>
          </Card>
        </TouchableOpacity>
      ))}
    </>
  );
}

function Row({ Icon, text }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <Icon color={colors.textDim} size={12} />
      <Text style={{ color: colors.textDim, fontSize: fontSize.xs }}>
        {text}
      </Text>
    </View>
  );
}

function Path() {
  const [role, setRole] = useState("");
  const [skills, setSkills] = useState("");
  const [out, setOut] = useState("");
  const [meta, setMeta] = useState(null);
  const [loading, setLoading] = useState(false);
  const run = async () => {
    if (!role.trim()) return;
    setLoading(true);
    setOut("");
    try {
      const skillsArr = skills
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const response = await api.post("/career/learning-path", {
        role,
        skills: skillsArr,
      });

      const data = response.data;
      setOut(data.roadmap_markdown);
      setMeta({ cached: data.cached, credits: data.credits_used });
    } catch (e) {
      setOut(isOutOfCredits(e) ? "" : "Failed: " + errorDetail(e, "error"));
    } finally {
      setLoading(false);
    }
  };
  return (
    <>
      <Card>
        <Label>Target role</Label>
        <Input
          value={role}
          onChangeText={setRole}
          placeholder="e.g. Backend Python Engineer"
        />
        <Label>Current skills (comma-separated)</Label>
        <Input
          value={skills}
          onChangeText={setSkills}
          placeholder="python, git"
        />
        <Text
          style={{ color: colors.textDim, fontSize: fontSize.xs, marginTop: 6 }}
        >
          5 credits · cached after first generation
        </Text>
        <Button
          title="Generate Path"
          onPress={run}
          loading={loading}
          disabled={!role.trim()}
          style={{ marginTop: spacing.md }}
          testID="career-path-btn"
        />
      </Card>
      {meta ? (
        <Text style={{ color: colors.textDim, fontSize: fontSize.xs }}>
          {meta.cached ? "✓ Cached (free)" : `Fresh · ${meta.credits} credits`}
        </Text>
      ) : null}
      {out ? (
        <Card>
          <Markdown style={mdStyles}>{String(out)}</Markdown>
          <ReportButton contentType="career" contentPreview={out} />
        </Card>
      ) : null}
    </>
  );
}
