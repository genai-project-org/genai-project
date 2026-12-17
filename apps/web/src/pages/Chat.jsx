import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useSelector, useDispatch } from 'react-redux';
import api, { API_BASE } from '@/lib/api';
import { setWalletBalance } from '@/store/slices/uiSlice';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import {
  Send, Sparkles, MessageSquare, Trash2, Pin, PinOff, Loader2,
  Copy, Check, Search, Plus, Paperclip, ChevronRight, Pencil, Flag,
  Share2, GraduationCap, Activity, Briefcase, Megaphone, Palette, Smile, Target, Plane,
  Mail, ListChecks, FolderOpen, Code2, Headset, ShoppingCart, CalendarDays, Users2,
  Square, RotateCcw, ArrowDown, ThumbsUp, ThumbsDown, FileText,
} from 'lucide-react';
import { toast } from 'sonner';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import 'highlight.js/styles/github-dark.css';
import { CHAT } from '@/constants/testIds';
import { cn } from '@/lib/utils';
import WorkspaceTimeline from '@/components/WorkspaceTimeline';
import QuestionCard from '@/components/chat/QuestionCard';
import CodeBlock from '@/components/chat/CodeBlock';
import AttachmentPreview from '@/components/chat/AttachmentPreview';
import CustomInstructionsDialog from '@/components/chat/CustomInstructionsDialog';
import ShareChatDialog from '@/components/chat/ShareChatDialog';
import { groupConversations } from '@/lib/chatGroups';
import {
  MentionChips, MentionPopup, activeMention, connectorHandle, extractMentions, filterConnectors,
} from '@/components/MentionPicker';

// Each prompt has a short `title` (shown in the list) and the full `prompt` inserted on click.
const TEMPLATE_CATEGORIES = [
  { category: 'Social', Icon: Share2, prompts: [
    { title: 'Tweet', prompt: "Write a tweet.\nTopic: Climate change.\nTone of voice: Disappointed." },
    { title: 'LinkedIn Post', prompt: "Create a LinkedIn post.\nTopic: AI race.\nTone of voice: Professional." },
    { title: 'Instagram Caption', prompt: "Write an Instagram caption.\nTopic: AI art generation.\nTone of voice: Creative." },
    { title: 'TikTok Caption', prompt: "Write a TikTok caption.\nTopic: AI video creation.\nTone of voice: Creative." },
    { title: 'Gift Suggestions', prompt: "Act as a gift recommender. Your first message should be: 'Who do you want to buy a gift for and what are their interests?'" },
    { title: 'Text to Emoji', prompt: "Act as an emoji generator. Create emojis for: 'spicy girls'." },
    { title: 'Motivate Others', prompt: "Generate unique and inspiring phrases to motivate others on social media." },
    { title: 'YouTube Video Script', prompt: "Write a super engaging YouTube script outline about Artificial General Intelligence in the creative industry." },
  ] },
  { category: 'Education', Icon: GraduationCap, prompts: [
    { title: 'English Teacher', prompt: "Act as an English teacher. Focus on pronunciation. Summarize the topic in two paragraphs. First topic: Adjective." },
    { title: 'Math Teacher', prompt: "Act as a math teacher. Solve: 346 × 569." },
    { title: 'Essay Writer', prompt: "Write a 1000-word APA-style essay.\nTopic: AI and Human Behaviors.\nResearch Question: How can artificial intelligence feed human intelligence?" },
    { title: 'Translator', prompt: "Translate the following sentence into Spanish: 'hello'." },
    { title: 'Text Corrector', prompt: "Correct and improve: 'Don't shy before other'." },
    { title: 'Explain', prompt: "Explain: Black hole." },
  ] },
  { category: 'Health & Nutrition', Icon: Activity, prompts: [
    { title: 'Dietitian', prompt: "Design a bodybuilding recipe for 2 people with approximately 500 calories per serving and a low glycemic index." },
    { title: 'Life Coach', prompt: "Act as a life coach. First message: 'How are you feeling today?, how can I help you?'" },
    { title: 'Fitness Plan', prompt: "Create a muscle-building fitness plan for someone who is currently not exercising." },
    { title: 'Meal Generator', prompt: "Prepare a vegan dinner using carrots, broccoli, corn, and soy milk." },
    { title: 'Yoga', prompt: "Describe six safe and effective yoga poses suitable for people of all ages." },
    { title: 'Better Sleep', prompt: "Ask my age and average sleep hours before giving three recommendations to improve sleep." },
    { title: 'Calorie Calculator', prompt: "Ask my age, gender, height, weight, activity level, and weight goal before calculating daily calorie needs." },
    { title: 'Health YouTube Channels', prompt: "Recommend 10 YouTube channels about health, nutrition, and sports." },
    { title: 'Training Plan', prompt: "Generate a hypertrophy training plan with 4 workouts per week and 1-hour sessions." },
  ] },
  { category: 'Business', Icon: Briefcase, prompts: [
    { title: 'Email Writer', prompt: "Generate a formal and impactful email using the details I provide." },
    { title: 'Legal Action', prompt: "Explain possible legal actions after a car accident where I was not at fault." },
    { title: 'Blog Ideas', prompt: "Generate blog post ideas about real estate." },
    { title: 'Mock Interview', prompt: "Conduct a job interview for an Office Clerk position, asking one question at a time." },
    { title: 'Advertiser', prompt: "Write an advertisement for the iPhone 14." },
    { title: 'Job Description', prompt: "Write a Marketing Head job description requiring at least 8 years of experience." },
  ] },
  { category: 'Marketing', Icon: Megaphone, prompts: [
    { title: 'Sell Me This Pen', prompt: "Sell me this pen creatively, concisely, and persuasively." },
    { title: 'Digital Marketing Strategy', prompt: "Explain digital marketing strategies for selling shoes in one paragraph." },
    { title: 'Social Media Manager', prompt: "Help manage an organization's Twitter account to increase brand awareness." },
    { title: 'SEO Generator', prompt: "Write a short SEO-friendly paragraph about the lifestyle of lions." },
    { title: 'Marketing Plan', prompt: "Ask about my product, then generate target audience, pain points, marketing copy, video script, and SEO keywords." },
    { title: 'Caption Generator', prompt: "Generate 10 Instagram captions about Fitness and Wellness with emojis and a profile-click CTA." },
  ] },
  { category: 'Artist', Icon: Palette, prompts: [
    { title: 'Poem', prompt: "Write a poem about love." },
    { title: 'Storyteller', prompt: "Tell a story about a non-technological person entering a high-tech world." },
    { title: 'Song Recommendations', prompt: "Recommend five Hip-Hop songs with a millionaire mood." },
    { title: 'Lyrics', prompt: "Write original romantic song lyrics inspired by the storytelling style of classic love songs." },
    { title: 'Short Movie', prompt: "Write an original short movie screenplay." },
  ] },
  { category: 'Fun', Icon: Smile, prompts: [
    { title: 'Dream Interpreter', prompt: "Interpret a dream about being chased by a giant spider." },
    { title: 'Math Joke', prompt: "Tell a joke about math." },
    { title: 'Emoji Translator', prompt: "Convert 'That's what she said.' into emojis." },
    { title: 'Space Advice', prompt: "Give spacecraft advice in the style of Elon Musk." },
    { title: 'Games', prompt: "Suggest games we can play together in chat." },
    { title: 'Role Play', prompt: "Role-play in a rainforest where you are a kind little pterosaur guiding me." },
  ] },
  { category: 'Career', Icon: Target, prompts: [
    { title: 'Password Generator', prompt: "Generate a secure password." },
    { title: 'To-Do List Creator', prompt: "Ask about my goal and knowledge level before creating a to-do list." },
    { title: 'Interview Questions', prompt: "Generate 10 interview questions for a Marketing Head." },
    { title: 'Career Counselor', prompt: "Advise someone pursuing a career in software engineering." },
    { title: 'Self-Help', prompt: "Provide advice on staying motivated during difficult times." },
    { title: 'Statistician', prompt: "Calculate how many million banknotes are in active use in the world." },
    { title: 'Financial Planning', prompt: "Provide financial planning guidance." },
    { title: 'Resume Editor', prompt: "Edit and improve my resume using the information I provide." },
  ] },
  { category: 'Travel', Icon: Plane, prompts: [
    { title: 'Travel Checklist', prompt: "Create a travel checklist for Iceland in August." },
    { title: 'Places to Visit', prompt: "Recommend beach destinations in America." },
    { title: 'Best Time to Visit', prompt: "When is the best time to visit Iceland?" },
    { title: 'France Activities', prompt: "Create a travel guide for France with must-see activities." },
    { title: 'Alaska Food Trip', prompt: "Plan a 3-day Alaska trip focused on croissants and local foods." },
    { title: 'Budget Travel', prompt: "Create a France travel guide with budgeting tips." },
    { title: 'Vacation Planner', prompt: "Plan a low-budget 3-day summer trip to Sydney focused on local attractions and theatre." },
    { title: 'Safe Travel Advisor', prompt: "Ask where I want to visit, then explain important cultural traditions and legal considerations." },
  ] },
  // Connector-powered categories below mirror services/mcp/registry.py's connector
  // categories — connecting more services from /connectors unlocks more of these for real.
  { category: 'Communication', Icon: Mail, prompts: [
    { title: 'Unread Email Summary', prompt: "Summarize my unread Gmail from today." },
    { title: 'Draft a Reply', prompt: "Draft a reply to the most recent email in my inbox." },
    { title: 'Post to Slack', prompt: "Post 'Standup notes are in the doc' to the #general channel in Slack." },
    { title: 'Slack Catch-Up', prompt: "What did I miss in Slack #announcements this week?" },
    { title: 'Schedule a Meeting', prompt: "Find a 30-minute slot tomorrow and create a Zoom meeting for it." },
  ] },
  { category: 'Calendar & Scheduling', Icon: CalendarDays, prompts: [
    { title: "Tomorrow's Agenda", prompt: "What's on my Google Calendar tomorrow?" },
    { title: 'Block Focus Time', prompt: "Block 2-4pm this Friday on my calendar for focus time." },
    { title: 'Reschedule', prompt: "Find my next meeting with the design team and suggest a new time that doesn't conflict with anything else." },
  ] },
  { category: 'Project Management', Icon: ListChecks, prompts: [
    { title: 'My Open Tickets', prompt: "List my open Jira tickets assigned to me." },
    { title: 'Create a Task', prompt: "Create an Asana task: 'Follow up with design on the onboarding flow', due Friday." },
    { title: "This Week in Linear", prompt: "What's due in Linear this week?" },
    { title: 'Board Status', prompt: "Summarize the status of my monday.com board." },
    { title: 'New Trello Card', prompt: "Add a card to my Trello 'To Do' list: 'Review Q3 budget'." },
  ] },
  { category: 'Docs & Files', Icon: FolderOpen, prompts: [
    { title: 'Search Notion', prompt: "Search my Notion workspace for the onboarding doc and summarize it." },
    { title: 'Confluence Page', prompt: "Create a Confluence page summarizing today's planning meeting." },
    { title: 'Draft a Doc', prompt: "Draft a Google Doc outlining this quarter's goals." },
    { title: 'Find a File', prompt: "Find the latest budget spreadsheet in my Dropbox." },
  ] },
  { category: 'Developer Tools', Icon: Code2, prompts: [
    { title: 'Open a GitHub Issue', prompt: "Open a GitHub issue in my repo for the login bug we discussed, with repro steps." },
    { title: 'PR Review Summary', prompt: "Summarize the open pull requests in my GitHub repo." },
    { title: 'Recent Errors', prompt: "What are the top unresolved Sentry issues from the last 24 hours?" },
    { title: 'Deploy Status', prompt: "What's the status of my latest Vercel deployment?" },
  ] },
  { category: 'CRM & Support', Icon: Headset, prompts: [
    { title: 'New HubSpot Contact', prompt: "Create a HubSpot contact for a lead I just talked to and log a note about the call." },
    { title: 'Open Conversations', prompt: "Summarize my open Intercom conversations that need a reply." },
    { title: 'Support Ticket', prompt: "Create a Zendesk ticket for a customer reporting a login issue." },
  ] },
  { category: 'Commerce & Finance', Icon: ShoppingCart, prompts: [
    { title: 'Recent Payments', prompt: "Summarize my last 10 Stripe charges and flag any refunds." },
    { title: 'Order Lookup', prompt: "Find a Shopify order by customer email and give me its status." },
    { title: 'Outstanding Invoices', prompt: "List my overdue QuickBooks invoices." },
  ] },
  { category: 'Social & Analytics', Icon: Users2, prompts: [
    { title: 'Traffic Snapshot', prompt: "Summarize this week's traffic from Google Analytics." },
    { title: 'Draft a Post', prompt: "Draft a LinkedIn post about our product launch." },
    { title: 'Schedule a Tweet', prompt: "Draft a tweet announcing our new feature." },
  ] },
];

export default function Chat() {
  const [conversations, setConversations] = useState([]);
  const [renamingId, setRenamingId] = useState(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [activeId, setActiveId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [flagged, setFlagged] = useState([]);
  const [flagOpen, setFlagOpen] = useState(false);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [streamText, setStreamText] = useState('');
  const [toolStatus, setToolStatus] = useState(null);
  const [connectors, setConnectors] = useState([]);
  const [mention, setMention] = useState(null); // {query, start} while typing "@..."
  const [mentionIdx, setMentionIdx] = useState(0);
  const inputRef = useRef(null);
  const [runPlan, setRunPlan] = useState(null);
  const [runSteps, setRunSteps] = useState([]);
  const [meta, setMeta] = useState(null);
  const [search, setSearch] = useState('');
  const [attachments, setAttachments] = useState([]);
  const [promptCat, setPromptCat] = useState(null); // starter prompts stay folded until a category is picked
  const [models, setModels] = useState([]);
  const [model, setModel] = useState(null);
  const [openTpl, setOpenTpl] = useState(null);
  const [tplOpen, setTplOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const scrollRef = useRef(null);
  const abortRef = useRef(null);          // AbortController of the reply being streamed
  const stickToBottomRef = useRef(true);   // follow new text only while the reader is at the bottom
  const titleTimerRef = useRef(null);
  const [showJump, setShowJump] = useState(false);
  const dispatch = useDispatch();
  const { access_token } = useSelector((s) => s.auth);

  const loadConversations = async () => {
    try {
      const { data } = await api.get('/chat/conversations');
      setConversations(data.items);
    } catch { }
  };

  useEffect(() => { loadConversations(); }, []);

  useEffect(() => {
    api.get('/chat/models').then(({ data }) => {
      setModels(data.items);
      // never land on a locked option — it renders selected but is unusable
      const usable = data.items.filter((m) => !m.locked);
      setModel(usable.find((m) => m.default)?.id ?? usable[0]?.id);
    }).catch(() => { });
  }, []);

  useEffect(() => {
    if (searchParams.get('new') === '1') {
      setActiveId(null);
      setMessages([]);
      setSearchParams({});
    }
  }, [searchParams, setSearchParams]);

  const openConv = async (id) => {
    setActiveId(id);
    const { data } = await api.get(`/chat/conversations/${id}`);
    setMessages(data.messages);
  };

  const loadFlagged = () =>
    api.get('/chat/flagged').then(({ data }) => setFlagged(data.items)).catch(() => {});

  useEffect(() => { loadFlagged(); }, []);

  const toggleFlag = async (message) => {
    try {
      const { data } = await api.post(`/chat/messages/${message.id}/flag`);
      setMessages((m) => m.map((x) => (x.id === message.id ? { ...x, flagged: data.flagged } : x)));
      loadFlagged();
      toast.success(data.flagged ? 'Prompt flagged' : 'Flag removed');
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Could not flag that prompt');
    }
  };

  // Thumbs up/down on a reply: click again to clear. Shown at once, put back if the save fails.
  const rateMessage = async (message, value) => {
    const next = message.feedback === value ? null : value;
    const set = (feedback) => setMessages((m) => m.map((x) => (x.id === message.id ? { ...x, feedback } : x)));
    set(next);
    try {
      await api.post(`/chat/messages/${message.id}/feedback`, { value: next });
    } catch (e) {
      set(message.feedback ?? null);
      toast.error(e.response?.data?.detail || 'Could not save your feedback');
    }
  };

  // Editing a prompt drops it and everything after it, then resends — same as starting the
  // conversation over from that point. The server truncates first so its history matches
  // what the user sees; if that fails we resend nothing rather than duplicate the thread.
  const editMessage = async (message, newText) => {
    if (streaming) return;
    const idx = messages.findIndex((m) => m.id === message.id);
    if (idx < 0) return;
    try {
      await api.delete(`/chat/conversations/${activeId}/messages/${message.id}`);
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Could not edit that message');
      return;
    }
    setMessages((m) => m.slice(0, idx));
    loadFlagged();   // the truncate may have removed flagged prompts
    await handleSend(newText, message.attachments || []);
  };

  // Follow the stream only while the reader is at the bottom; scrolling up to read frees them
  // from being yanked down, and a "latest" button brings them back.
  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickToBottomRef.current) el.scrollTop = el.scrollHeight;
  }, [messages, streamText, runSteps]);

  const onScrollChat = () => {
    const el = scrollRef.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    stickToBottomRef.current = atBottom;
    setShowJump(!atBottom);
  };

  const jumpToLatest = () => {
    const el = scrollRef.current;
    if (!el) return;
    stickToBottomRef.current = true;
    setShowJump(false);
    el.scrollTo ? el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' }) : (el.scrollTop = el.scrollHeight);
  };

  useEffect(() => () => clearTimeout(titleTimerRef.current), []);

  // `overrideText`/`overrideAttachments` are set when resending an edited prompt — the
  // composer is left alone in that case. Callers must invoke this explicitly, never as a
  // bare event handler, or the click event would arrive as overrideText.
  useEffect(() => {
    const load = () => api.get('/mcp/connectors').then(({ data }) => setConnectors(data || [])).catch(() => {});
    load();
    window.addEventListener('focus', load); // pick up a connector just connected in another tab
    return () => window.removeEventListener('focus', load);
  }, []);

  const mentionItems = mention ? filterConnectors(connectors, mention.query) : [];
  const mentionedIds = extractMentions(input, connectors);

  const onInputChange = (e) => {
    const v = e.target.value;
    setInput(v);
    const m = activeMention(v, e.target.selectionStart ?? v.length);
    setMention(m);
    setMentionIdx(0);
  };

  const pickMention = (c) => {
    if (!mention) return;
    const insert = `@${connectorHandle(c)} `;
    const caret = mention.start + mention.query.length + 1;
    const next = input.slice(0, mention.start) + insert + input.slice(caret);
    setInput(next);
    setMention(null);
    const pos = mention.start + insert.length;
    setTimeout(() => { inputRef.current?.focus(); inputRef.current?.setSelectionRange(pos, pos); }, 0);
  };

  const removeMention = (c) => {
    setInput((v) => v.replace(new RegExp(`(^|\\s)@${connectorHandle(c)}(?![A-Za-z0-9_])\\s?`, 'i'), '$1'));
  };

  const handleSend = async (overrideText, overrideAttachments) => {
    const resending = typeof overrideText === 'string';
    const text = (resending ? overrideText : input).trim();
    // The preview fields only exist for the card above the box; the server needs just the reference.
    const sentAttachments = resending ? (overrideAttachments || []) : attachments.map(({ chars, truncated, preview, ocr_pictures, ...ref }) => ref);
    if ((!text && sentAttachments.length === 0) || streaming) return;
    // A file still on its way up would be left out of the message (and appear afterwards), so wait for it.
    if (!resending && uploading) { toast.error('Please wait for your file to finish uploading, then send.'); return; }
    if (!text) { toast.error('Please add a message with your file'); return; }

    if (!resending) { setInput(''); setAttachments([]); }
    setStreaming(true);
    stickToBottomRef.current = true;
    setShowJump(false);
    const controller = new AbortController();
    abortRef.current = controller;
    setStreamText('');
    setMeta(null);
    setToolStatus(null);
    setRunPlan(null);
    setRunSteps([]);
    // Optimistically add user message
    const tempUserMsg = { id: 'tmp-' + Date.now(), role: 'user', content: text, attachments: sentAttachments };
    setMessages((m) => [...m, tempUserMsg]);

    // Kept outside the try so a Stop (which aborts the read) can still keep what had arrived.
    let finalText = '';
    let finalMeta = null;
    let finalPlan = null;
    let finalQuestion = null;
    let savedId = null;
    const stepMap = new Map();
    try {
      const res = await fetch(`${API_BASE}/chat/stream`, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${access_token}`,
        },
        body: JSON.stringify({ content: text, conversation_id: activeId, attachments: sentAttachments, model, mentions: extractMentions(text, connectors) }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || 'Chat failed');
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let convId = activeId;
      let errText = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split('\n\n');
        buffer = events.pop() || '';
        for (const evt of events) {
          if (!evt.startsWith('data:')) continue;
          const payload = evt.replace(/^data:\s*/, '').trim();
          if (payload === '[DONE]') continue;
          try {
            const obj = JSON.parse(payload);
            if (obj.type === 'conversation') {
              convId = obj.conversation_id;
              if (!activeId) setActiveId(convId);
              // Swap the optimistic id for the real one, so Edit works on a message you
              // just sent instead of only after reopening the conversation.
              if (obj.user_message_id) {
                setMessages((m) => m.map((x) => (x.id === tempUserMsg.id ? { ...x, id: obj.user_message_id } : x)));
              }
            } else if (obj.type === 'meta') {
              finalMeta = obj;
              setMeta(obj);
            } else if (obj.type === 'delta') {
              finalText += obj.content;
              setStreamText(finalText);
              setToolStatus(null);
            } else if (obj.type === 'reset') {
              // The text streamed so far was a plan that is now shown in the timeline.
              finalText = '';
              setStreamText('');
            } else if (obj.type === 'error') {
              errText = obj.message;
              toast.error(obj.message);
            } else if (obj.type === 'plan') {
              finalPlan = { text: obj.text, items: obj.items };
              setRunPlan(finalPlan);
            } else if (obj.type === 'step') {
              const { type: _t, ...step } = obj;
              stepMap.set(step.id, step);
              setRunSteps([...stepMap.values()]);
            } else if (obj.type === 'question') {
              // The assistant is asking the user to choose; shown as a card under its message.
              finalQuestion = { questions: obj.questions };
            } else if (obj.type === 'warn') {
              toast.info(obj.message);
            } else if (obj.type === 'tool_status') {
              // Transient "Using Slack..." style status while a connected
              // service's tool is being called — not part of the saved reply.
              setToolStatus(obj.message);
            } else if (obj.type === 'saved') {
              savedId = obj.assistant_message_id || null;
              // The stream carries the new balance, so no extra GET /wallet/ round-trip.
              if (typeof obj.balance === 'number') dispatch(setWalletBalance(obj.balance));
            }
          } catch { }
        }
      }
      // Commit assistant message
      if (!finalText && stepMap.size > 0) finalText = errText || 'The run ended before a final answer was produced.';
      if (finalText) {
        setMessages((m) => [...m, {
          id: savedId || 'asst-' + Date.now(), role: 'assistant', content: finalText,
          provider: finalMeta?.provider, model: finalMeta?.model,
          plan: finalPlan, steps: [...stepMap.values()], question: finalQuestion,
        }]);
      }
      setStreamText('');
      setRunPlan(null);
      setRunSteps([]);
      setMeta(null);
      // Refresh conversations list; the server names a new chat a moment after the first reply.
      loadConversations();
      clearTimeout(titleTimerRef.current);
      titleTimerRef.current = setTimeout(loadConversations, 4000);
    } catch (err) {
      if (err?.name === 'AbortError' || controller.signal.aborted) {
        // The user pressed Stop: keep whatever had arrived, marked as stopped. (The server
        // saves and charges only for finished replies, so this partial one is local to this view.)
        if (finalText || stepMap.size > 0) {
          setMessages((m) => [...m, {
            id: 'asst-' + Date.now(), role: 'assistant', content: finalText,
            provider: finalMeta?.provider, model: finalMeta?.model,
            plan: finalPlan, steps: [...stepMap.values()], question: finalQuestion, stopped: true,
          }]);
        }
        setStreamText('');
        setRunPlan(null);
        setRunSteps([]);
        setMeta(null);
      } else {
        toast.error(err.message || 'Failed to send');
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setStreaming(false);
    }
  };

  const stopStreaming = () => abortRef.current?.abort();

  // Regenerate = ask the same question again: drop the user's message and everything after it
  // (same server-side truncation as editing a prompt), then send it unchanged.
  const regenerate = () => {
    if (streaming) return;
    const lastAsst = messages.map((m) => m.role).lastIndexOf('assistant');
    const prompt = [...messages.slice(0, lastAsst)].reverse().find((m) => m.role === 'user');
    if (prompt) editMessage(prompt, prompt.content);
  };

  const deleteConv = async (id) => {
    await api.delete(`/chat/conversations/${id}`);
    if (activeId === id) { setActiveId(null); setMessages([]); }
    loadConversations();
    loadFlagged();   // its messages are gone, so any flags on them are too
  };

  const startRename = (c) => { setRenamingId(c.id); setRenameDraft(c.title); };
  const cancelRename = () => setRenamingId(null);
  const commitRename = async (c) => {
    if (renamingId !== c.id) return;   // Escape or a second blur already handled it
    const title = renameDraft.trim();
    setRenamingId(null);
    if (!title || title === c.title) return;
    setConversations((list) => list.map((x) => (x.id === c.id ? { ...x, title } : x)));
    try {
      await api.patch(`/chat/conversations/${c.id}`, { title });
    } catch (err) {
      setConversations((list) => list.map((x) => (x.id === c.id ? { ...x, title: c.title } : x)));
      toast.error(err.response?.data?.detail || "Couldn't rename that chat");
    }
  };

  const togglePin = async (id) => {
    await api.post(`/chat/conversations/${id}/pin`);
    loadConversations();
  };

  const filtered = conversations.filter(c => c.title.toLowerCase().includes(search.toLowerCase()));

  const handleFilePick = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;
    setUploading(true);
    try {
      const uploaded = [];
      for (const file of files) {
        if (file.size > 8 * 1024 * 1024) { toast.error(`${file.name}: max 8MB`); continue; }
        const form = new FormData();
        form.append('file', file);
        const headers = { 'Content-Type': 'multipart/form-data' };
        if (file.type.startsWith('image/')) {
          const { data } = await api.post('/uploads/image', form, { headers });
          uploaded.push({ url: data.url, content_type: data.content_type, filename: data.filename, key: data.key });
        } else {
          // PDFs and text/code files: the server reads the text and we keep only a reference.
          const { data } = await api.post('/uploads/document', form, { headers });
          uploaded.push({
            kind: 'document', doc_id: data.doc_id, filename: data.filename, content_type: data.content_type,
            chars: data.chars, truncated: data.truncated, preview: data.preview, ocr_pictures: data.ocr_pictures, // for the preview card only; not sent
          });
        }
      }
      setAttachments((a) => [...a, ...uploaded]);
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Upload failed');
    } finally { setUploading(false); }
  };

  const removeAttachment = (idx) => setAttachments((a) => a.filter((_, i) => i !== idx));

  return (
    <div className="flex h-full min-h-0">
      {/* Chat history sidebar */}
      <div className="hidden lg:flex w-[260px] flex-col border-r border-border">
        <div className="p-3 border-b border-border">
          <Button className="w-full justify-start gap-2" variant="outline" onClick={() => { setActiveId(null); setMessages([]); }}>
            <Plus className="h-4 w-4" /> New chat
          </Button>
        </div>
        <div className="p-3 border-b border-border">
          <div className="relative">
            <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
            <Input placeholder="Search chats" value={search} onChange={(e) => setSearch(e.target.value)} className="pl-8 h-8 text-sm" />
          </div>
        </div>

        {/* Flagged prompts — reuse them by clicking into the conversation they came from */}
        {flagged.length > 0 && (
          <div className="border-b border-border flex flex-col" data-testid="chat-flagged">
            <button
              onClick={() => setFlagOpen((v) => !v)}
              className="flex items-center gap-1 px-3 py-2 text-[11px] uppercase tracking-wider text-muted-foreground/70 font-medium hover:text-muted-foreground"
              data-testid="chat-flagged-toggle"
            >
              <ChevronRight className={cn('h-3 w-3 transition-transform', flagOpen && 'rotate-90')} strokeWidth={2.5} />
              <span>Flagged Prompts</span>
              <span className="ml-auto text-primary normal-case tracking-normal">{flagged.length}</span>
            </button>
            {flagOpen && (
              <div className="overflow-y-auto px-2 pb-2 max-h-[30vh]">
                {flagged.map((f) => (
                  <button
                    key={f.id}
                    onClick={() => (f.conversation_id ? openConv(f.conversation_id) : setInput(f.content))}
                    title={f.content}
                    className="w-full text-left flex items-start gap-2 rounded-md px-2 py-1.5 text-xs text-muted-foreground hover:bg-accent/60 hover:text-foreground"
                  >
                    <Flag className="h-3 w-3 flex-shrink-0 mt-0.5 text-primary fill-current" />
                    <span className="line-clamp-2 flex-1">{f.content}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Templates */}
        <div className="border-b border-border flex flex-col" data-testid="chat-templates">
          <button
            onClick={() => setTplOpen((v) => !v)}
            className="flex items-center gap-1 px-3 py-2 text-[11px] uppercase tracking-wider text-muted-foreground/70 font-medium hover:text-muted-foreground"
          >
            <ChevronRight className={cn('h-3 w-3 transition-transform', tplOpen && 'rotate-90')} strokeWidth={2.5} />
            <span>Suggested Prompts</span>
          </button>
          {tplOpen && (
            <div className="overflow-y-auto px-2 pb-2 max-h-[40vh]">
              {TEMPLATE_CATEGORIES.map((c, idx) => {
                const isOpen = openTpl === idx;
                return (
                  <div key={c.category}>
                    <button
                      onClick={() => setOpenTpl(isOpen ? null : idx)}
                      className="w-full flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-muted-foreground hover:bg-accent/60 hover:text-foreground"
                    >
                      <c.Icon className="h-4 w-4 flex-shrink-0 text-primary/70" />
                      <span className="truncate flex-1 text-left">{c.category}</span>
                      <ChevronRight className={cn('h-3.5 w-3.5 flex-shrink-0 transition-transform', isOpen && 'rotate-90')} />
                    </button>
                    {isOpen && (
                      <div className="pb-1">
                        {c.prompts.map((p) => (
                          <button
                            key={p.title}
                            onClick={() => setInput(p.prompt)}
                            title={p.prompt}
                            className="w-full text-left rounded-md pl-8 pr-2 py-1.5 text-xs text-muted-foreground hover:bg-accent/60 hover:text-foreground"
                          >
                            {p.title}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="border-b border-border p-2" data-testid="chat-custom-instructions">
          <CustomInstructionsDialog />
        </div>

        <div className="flex-1 overflow-y-auto p-2">
          {filtered.length === 0 && <div className="text-xs text-muted-foreground text-center py-8">No conversations yet</div>}
          {groupConversations(filtered).map((group) => (
            <div key={group.label}>
              <div data-testid="chat-group-label" className="px-2 pt-3 pb-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground/70">
                {group.label}
              </div>
              {group.items.map((c) => (
                <div key={c.id} data-testid={CHAT.conversationItem}
                  className={cn(
                    'group flex items-center gap-2 rounded-md px-2 py-1.5 cursor-pointer text-sm mb-0.5',
                    activeId === c.id ? 'bg-accent' : 'hover:bg-accent/60'
                  )}
                  onClick={() => openConv(c.id)}
                >
                  <MessageSquare className="h-3.5 w-3.5 flex-shrink-0 text-muted-foreground" />
                  {renamingId === c.id ? (
                    <input
                      data-testid="chat-rename-input"
                      autoFocus
                      value={renameDraft}
                      maxLength={120}
                      aria-label="Chat name"
                      onChange={(e) => setRenameDraft(e.target.value)}
                      onClick={(e) => e.stopPropagation()}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') { e.preventDefault(); commitRename(c); }
                        else if (e.key === 'Escape') { e.preventDefault(); cancelRename(); }
                      }}
                      onBlur={() => commitRename(c)}
                      className="min-w-0 flex-1 rounded border border-border bg-background px-1 py-0.5 text-sm outline-none focus:border-primary"
                    />
                  ) : (
                    <span className="truncate flex-1" onDoubleClick={(e) => { e.stopPropagation(); startRename(c); }}>{c.title}</span>
                  )}
                  {c.pinned && <Pin className="h-3 w-3 text-primary" />}
                  <button aria-label="Rename chat" title="Rename" onClick={(e) => { e.stopPropagation(); startRename(c); }} className="opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-foreground text-muted-foreground p-0.5">
                    <Pencil className="h-3 w-3" />
                  </button>
                  <button onClick={(e) => { e.stopPropagation(); togglePin(c.id); }} className="opacity-0 group-hover:opacity-100 hover:text-foreground text-muted-foreground p-0.5">
                    {c.pinned ? <PinOff className="h-3 w-3" /> : <Pin className="h-3 w-3" />}
                  </button>
                  <button onClick={(e) => { e.stopPropagation(); deleteConv(c.id); }} className="opacity-0 group-hover:opacity-100 hover:text-destructive text-muted-foreground p-0.5">
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>

      {/* Chat area */}
      <div className="flex-1 flex flex-col min-w-0">
        {activeId && messages.length > 0 && (
          <div className="flex justify-end border-b border-border px-3 py-1" data-testid="chat-topbar">
            <ShareChatDialog conversationId={activeId} />
          </div>
        )}
        <div ref={scrollRef} onScroll={onScrollChat} className="relative flex-1 overflow-y-auto">
          {messages.length === 0 && !streaming && (
            <div data-testid={CHAT.emptyState} className="h-full flex flex-col items-center justify-center px-4 text-center">
              <div className="h-14 w-14 rounded-2xl bg-primary/10 border border-primary/20 flex items-center justify-center mb-6">
                <Sparkles className="h-7 w-7 text-primary" strokeWidth={1.5} />
              </div>
              <h2 className="font-display text-3xl font-medium tracking-tight">How can I help you today?</h2>
              <p className="text-muted-foreground mt-2 text-sm max-w-md">
                Ask anything, or @mention a connected app to take action. Pick a starter below if you like.
              </p>
              <div className="mt-8 w-full max-w-2xl">
                <div className="flex flex-wrap gap-2 justify-center mb-4" data-testid="chat-prompt-categories">
                  {TEMPLATE_CATEGORIES.map((c, idx) => (
                    <button
                      key={c.category}
                      onClick={() => setPromptCat(promptCat === idx ? null : idx)}
                      className={cn(
                        'inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-sm border transition-all',
                        promptCat === idx
                          ? 'border-primary bg-primary/10 text-foreground shadow-sm'
                          : 'border-border text-muted-foreground hover:border-primary/40 hover:text-foreground'
                      )}
                    >
                      <c.Icon className="h-3.5 w-3.5" />
                      {c.category}
                    </button>
                  ))}
                </div>
                {promptCat !== null && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {TEMPLATE_CATEGORIES[promptCat].prompts.map((s) => (
                      <button key={s.title} onClick={() => setInput(s.prompt)} className="text-left rounded-lg border border-border bg-card hover:border-primary/40 transition-colors px-4 py-3">
                        <div className="text-sm font-medium">{s.title}</div>
                        <div className="text-xs text-muted-foreground mt-1 line-clamp-2 whitespace-pre-line">{s.prompt}</div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="max-w-3xl mx-auto px-4 py-6 space-y-6">
            {messages.map((m, i) => (
              <MessageBlock
                key={m.id}
                message={m}
                onEdit={streaming ? undefined : editMessage}
                onFlag={toggleFlag}
                onRate={rateMessage}
                onRegenerate={!streaming && m.role === 'assistant' && i === messages.length - 1 ? regenerate : undefined}
                onAnswer={(text) => handleSend(text)}
                answered={i < messages.length - 1}
                answerText={messages[i + 1]?.role === 'user' ? messages[i + 1].content : undefined}
                answerDisabled={streaming}
              />
            ))}
            {streaming && (runPlan || runSteps.length > 0) && (
              <div className="pl-12">
                <WorkspaceTimeline plan={runPlan} steps={runSteps} live />
              </div>
            )}
            {streaming && streamText && (
              <MessageBlock message={{ role: 'assistant', content: streamText, provider: meta?.provider, model: meta?.model, streaming: true }} />
            )}
            {streaming && !streamText && (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                {toolStatus || (runSteps.length > 0 ? 'Working through your request...' : meta ?`Streaming from ${meta.model}...` : 'Thinking...')}
              </div>
            )}
          </div>
        </div>

        {showJump && (
          <div className="relative">
            <button
              type="button"
              onClick={jumpToLatest}
              aria-label="Scroll to latest message"
              data-testid="chat-jump-latest"
              className="absolute -top-12 left-1/2 z-10 -translate-x-1/2 flex h-8 w-8 items-center justify-center rounded-full border border-border bg-card shadow-md hover:bg-accent"
            >
              <ArrowDown className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Input */}
        <div className="border-t border-border bg-background p-4">
          <div className="max-w-3xl mx-auto">
            {attachments.length > 0 && (
              <div className="mb-2 flex max-h-56 flex-wrap gap-2 overflow-y-auto">
                {attachments.map((att, idx) => (
                  <AttachmentPreview key={idx} attachment={att} onRemove={() => removeAttachment(idx)} />
                ))}
              </div>
            )}
            {models.length > 0 && (
              <div className="mb-2 flex items-center gap-2">
                <span className="text-xs text-muted-foreground">Model:</span>
                <select
                  value={model ?? ''}
                  onChange={(e) => setModel(e.target.value)}
                  title={models.find((m) => m.id === model)?.description}
                  className="text-xs rounded-lg border border-border bg-card px-2.5 py-1.5 text-foreground focus:outline-none focus:border-primary/50 cursor-pointer"
                >
                  {models.map((m) => (
                    <option key={m.id} value={m.id} disabled={m.locked}>
                      {m.name} — {m.locked ? 'Unlocks with any purchase' : m.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="relative rounded-xl border border-border bg-card focus-within:border-primary/50 transition-colors">
              {mention && mentionItems.length > 0 && (
                <MentionPopup items={mentionItems} index={mentionIdx} onPick={pickMention} onHover={setMentionIdx} />
              )}
              <MentionChips ids={mentionedIds} connectors={connectors} onRemove={removeMention} />
              <Textarea
                ref={inputRef}
                data-testid={CHAT.input}
                value={input}
                onChange={onInputChange}
                onKeyDown={(e) => {
                  if (mention && mentionItems.length > 0) {
                    if (e.key === 'ArrowDown') { e.preventDefault(); setMentionIdx((i) => (i + 1) % mentionItems.length); return; }
                    if (e.key === 'ArrowUp') { e.preventDefault(); setMentionIdx((i) => (i - 1 + mentionItems.length) % mentionItems.length); return; }
                    if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pickMention(mentionItems[mentionIdx]); return; }
                    if (e.key === 'Escape') { e.preventDefault(); setMention(null); return; }
                  }
                  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSend(); }
                }}
                placeholder="Message IEMA.ai..."
                rows={1}
                className="min-h-[52px] max-h-[200px] resize-none border-0 focus-visible:ring-0 pr-24 pl-12 py-3.5"
              />
              <input ref={fileInputRef} type="file" accept="image/*,application/pdf,.pdf,.docx,.pptx,.xlsx,.txt,.md,.csv,.tsv,.json,.jsonl,.xml,.yaml,.yml,.toml,.ini,.log,.html,.css,.js,.jsx,.ts,.tsx,.py,.java,.c,.h,.cpp,.cs,.go,.rs,.rb,.php,.sh,.sql" multiple hidden onChange={handleFilePick} data-testid="chat-file-input" />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading || streaming}
                className="absolute left-2 bottom-2.5 h-8 w-8 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
                data-testid="chat-attach-btn"
                title="Attach an image or document (PDF, Word, PowerPoint, Excel, text)"
              >
                {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Paperclip className="h-4 w-4" />}
              </button>
              {streaming ? (
                <Button
                  data-testid="chat-stop-btn"
                  onClick={stopStreaming}
                  aria-label="Stop generating"
                  title="Stop generating"
                  size="icon"
                  className="absolute right-2 bottom-2 h-8 w-8 rounded-lg"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                </Button>
              ) : (
                <Button
                  data-testid={CHAT.sendBtn}
                  onClick={() => handleSend()}
                  disabled={uploading || (!input.trim() && attachments.length === 0)}
                  aria-label="Send message"
                  size="icon"
                  className="absolute right-2 bottom-2 h-8 w-8 rounded-lg"
                >
                  <Send className="h-4 w-4" />
                </Button>
              )}
            </div>
            <div className="text-xs text-muted-foreground text-center mt-2">
              Enter to send, Shift+Enter for newline
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function MessageBlock({ message, onEdit, onFlag, onRate, onRegenerate, onAnswer, answered, answerText, answerDisabled }) {
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.content);
  const copy = () => {
    navigator.clipboard.writeText(message.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const isUser = message.role === 'user';
  // A tmp- id means the optimistic message has no server row yet, so there is nothing to
  // truncate from or flag — both appear once the stream reports the real id.
  const hasRow = !String(message.id || '').startsWith('tmp-');
  const canEdit = isUser && !!onEdit && hasRow;
  const canFlag = isUser && !!onFlag && hasRow;

  const startEdit = () => { setDraft(message.content); setEditing(true); };
  const saveEdit = () => {
    const next = draft.trim();
    if (!next || next === message.content) { setEditing(false); return; }
    setEditing(false);
    onEdit(message, next);
  };
  return (
    <div data-testid={CHAT.message} className={cn('group flex gap-4 animate-fade-in-up', isUser && 'flex-row-reverse')}>
      <div className={cn(
        'h-8 w-8 rounded-md flex items-center justify-center flex-shrink-0 mt-1',
        isUser ? 'bg-primary/15 text-primary' : 'bg-foreground text-background'
      )}>
        {isUser ? <span className="text-xs font-semibold">You</span> : <Sparkles className="h-4 w-4" />}
      </div>
      <div className={cn('flex-1 min-w-0', isUser && 'flex justify-end')}>
        {editing ? (
          <div className="w-full max-w-[85%] space-y-2" data-testid="chat-message-edit">
            <Textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); saveEdit(); }
                if (e.key === 'Escape') setEditing(false);
              }}
              rows={3}
              autoFocus
              className="resize-none"
              data-testid="chat-message-edit-input"
            />
            <div className="flex items-center justify-between gap-3">
              <span className="text-[11px] text-muted-foreground">
                Resending replaces every reply after this message.
              </span>
              <div className="flex items-center gap-2 flex-shrink-0">
                <button
                  onClick={() => setEditing(false)}
                  className="text-xs text-muted-foreground hover:text-foreground"
                  data-testid="chat-message-edit-cancel"
                >
                  Cancel
                </button>
                <Button
                  size="sm"
                  onClick={saveEdit}
                  disabled={!draft.trim() || draft.trim() === message.content}
                  data-testid="chat-message-edit-save"
                >
                  Send
                </Button>
              </div>
            </div>
          </div>
        ) : (
        <div className={cn(
          isUser ? 'rounded-2xl rounded-tr-sm bg-primary/10 border border-primary/20 px-4 py-2.5 max-w-[85%]' : 'w-full'
        )}>
          {message.attachments && message.attachments.length > 0 && (
            <div className={cn('flex flex-wrap gap-2', isUser ? 'mb-2' : 'mb-3')}>
              {message.attachments.map((att, idx) => (
                att.kind === 'document' ? (
                  <div key={idx} className="inline-flex items-center gap-2 rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs">
                    <FileText className="h-3.5 w-3.5 text-primary" />
                    <span className="truncate max-w-[200px]">{att.filename}</span>
                  </div>
                ) : (
                  <img key={idx} src={att.url} alt={att.filename} className="rounded-lg max-h-48 max-w-full border border-border" />
                )
              ))}
            </div>
          )}
          {!isUser && (message.plan || message.steps?.length > 0) && (
            <WorkspaceTimeline plan={message.plan} steps={message.steps} />
          )}
          <div className={cn('prose-chat', message.streaming && 'cursor-blink')}>
            <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeHighlight]} components={{ pre: CodeBlock }}>
              {message.content}
            </ReactMarkdown>
          </div>
          {!isUser && !message.streaming && message.question?.questions?.length > 0 && (
            <QuestionCard
              questions={message.question.questions}
              answered={!!answered}
              answer={answerText}
              disabled={answerDisabled}
              onSubmit={onAnswer}
            />
          )}
          {!isUser && !message.streaming && (
            <div className="flex items-center gap-3 mt-3 opacity-0 group-hover:opacity-100 transition-opacity">
              <button onClick={copy} className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1.5">
                {copied ? <><Check className="h-3 w-3" /> Copied</> : <><Copy className="h-3 w-3" /> Copy</>}
              </button>
              {onRate && !message.stopped && hasRow && !String(message.id).startsWith('asst-') && (
                <>
                  {[['up', 'Good response', ThumbsUp], ['down', 'Bad response', ThumbsDown]].map(([value, label, Icon]) => (
                    <button
                      key={value}
                      onClick={() => onRate(message, value)}
                      aria-label={label}
                      aria-pressed={message.feedback === value}
                      className={cn('text-xs flex items-center', message.feedback === value ? 'text-primary' : 'text-muted-foreground hover:text-foreground')}
                    >
                      <Icon className={cn('h-3.5 w-3.5', message.feedback === value && 'fill-current')} />
                    </button>
                  ))}
                </>
              )}
              {onRegenerate && (
                <button
                  onClick={onRegenerate}
                  aria-label="Regenerate response"
                  className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1.5"
                >
                  <RotateCcw className="h-3 w-3" /> Regenerate
                </button>
              )}
              {message.model && <span className="text-xs text-muted-foreground">{message.model}</span>}
              {message.stopped && <span className="text-xs text-muted-foreground italic">Stopped</span>}
            </div>
          )}
          {isUser && (
            <div className="flex items-center justify-end gap-3 mt-2 opacity-0 group-hover:opacity-100 transition-opacity">
              {/* Copy works on an optimistic message too; Edit needs a real id to truncate from. */}
              <button
                onClick={copy}
                className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1.5"
                data-testid="chat-prompt-copy-btn"
              >
                {copied ? <><Check className="h-3 w-3" /> Copied</> : <><Copy className="h-3 w-3" /> Copy</>}
              </button>
              {canEdit && (
                <button
                  onClick={startEdit}
                  className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1.5"
                  data-testid="chat-message-edit-btn"
                >
                  <Pencil className="h-3 w-3" /> Edit
                </button>
              )}
              {canFlag && (
                <button
                  onClick={() => onFlag(message)}
                  className={cn(
                    'text-xs flex items-center gap-1.5',
                    message.flagged ? 'text-primary' : 'text-muted-foreground hover:text-foreground'
                  )}
                  data-testid="chat-prompt-flag-btn"
                >
                  <Flag className={cn('h-3 w-3', message.flagged && 'fill-current')} />
                  {message.flagged ? 'Flagged' : 'Flag'}
                </button>
              )}
            </div>
          )}
        </div>
        )}
      </div>
    </div>
  );
}
