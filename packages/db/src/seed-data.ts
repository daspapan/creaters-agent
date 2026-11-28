/**
 * Seed data copied from KidsContent_Agent_Tracker.xlsx.
 *
 * It gives the dashboard something real to show on day one and doubles as the
 * fixture for the integration tests (P0-T04 checks these exact rows).
 *
 * Status mapping from the sheets:
 *   - Where the Content Calendar and Draft Tracker disagree, we use the Draft
 *     Tracker because it is more specific (ST-004 "In Revision", ST-005 "Pending Review").
 *   - "Idea" without a brief -> PENDING_REVIEW (waiting for Ananya's Monday review).
 *   - Week 3 "TBD - Agent to propose" is not seeded; the agent proposes it.
 */

import type { ContentStatus } from "@kids/core";

export const SEED_STORIES: Array<{
  id: string;
  title: string;
  ageGroup: "1-3" | "3-5" | "5-8";
  moral: string;
  weekNo: number;
  status: ContentStatus;
}> = [
  {
    id: "ST-001",
    title: "The Little Star Who Was Afraid of the Dark",
    ageGroup: "3-5",
    moral: "Courage",
    weekNo: 1,
    status: "PUBLISHED",
  },
  {
    id: "ST-002",
    title: "Mia Learns to Share Her Colours",
    ageGroup: "1-3",
    moral: "Sharing",
    weekNo: 1,
    status: "PUBLISHED",
  },
  {
    id: "ST-003",
    title: "The River and the Thirsty Village",
    ageGroup: "5-8",
    moral: "Kindness",
    weekNo: 1,
    status: "SCHEDULED",
  },
  {
    id: "ST-004",
    title: "Bunny's Big Rainy Day Adventure",
    ageGroup: "3-5",
    moral: "Adaptability",
    weekNo: 2,
    status: "IN_REVISION",
  },
  {
    id: "ST-005",
    title: "The Moonlight Library",
    ageGroup: "5-8",
    moral: "Curiosity",
    weekNo: 2,
    status: "DRAFT_REVIEW",
  },
  {
    id: "ST-006",
    title: "Grandma's Secret Recipe",
    ageGroup: "3-5",
    moral: "Patience",
    weekNo: 2,
    status: "PENDING_REVIEW",
  },
];

/** Times in the sheet are IST; stored here as UTC ISO strings. */
export const SEED_POSTS: Array<{
  id: string;
  storyId: string;
  platform: "instagram" | "youtube" | "spotify";
  format: string;
  scheduledAt: string;
  caption: string;
  hashtagCount: number;
  status: ContentStatus;
  url: string | null;
}> = [
  {
    id: "PUB-001",
    storyId: "ST-001",
    platform: "instagram",
    format: "Reel (60s)",
    scheduledAt: "2026-12-03T12:30:00Z", // 18:00 IST
    caption: "She was afraid of the dark. Until she learned to become the light. 🌟",
    hashtagCount: 28,
    status: "PUBLISHED",
    url: "https://ig.me/reel/xyz001",
  },
  {
    id: "PUB-002",
    storyId: "ST-002",
    platform: "instagram",
    format: "Carousel",
    scheduledAt: "2026-12-05T04:30:00Z", // 10:00 IST
    caption: "5 slides. 1 crayon. Everything changed. 🖍️",
    hashtagCount: 24,
    status: "PUBLISHED",
    url: "https://ig.me/p/xyz002",
  },
  {
    id: "PUB-003",
    storyId: "ST-003",
    platform: "spotify",
    format: "Audio Story",
    scheduledAt: "2026-12-07T02:30:00Z", // 08:00 IST
    caption: "New bedtime story. 11 minutes. Zero screens required.",
    hashtagCount: 0,
    status: "SCHEDULED",
    url: null,
  },
  {
    id: "PUB-004",
    storyId: "ST-004",
    platform: "instagram",
    format: "Reel (60s)",
    scheduledAt: "2026-12-10T13:00:00Z", // 18:30 IST
    caption: "Rainy days are just adventure in disguise. 🌧️🐰",
    hashtagCount: 26,
    status: "READY_TO_SCHEDULE", // sheet: "Pending Approval"
    url: null,
  },
  {
    id: "PUB-005",
    storyId: "ST-005",
    platform: "youtube",
    format: "YouTube Short",
    scheduledAt: "2026-12-12T10:30:00Z", // 16:00 IST
    caption: "What if books could only be read by moonlight?",
    hashtagCount: 18,
    status: "READY_TO_SCHEDULE", // sheet: "Pending Approval"
    url: null,
  },
];

export const SEED_METRICS = [
  {
    postId: "PUB-001",
    capturedAt: "2026-12-04T12:30:00Z",
    views: 142_000,
    likes: 8_400,
    comments: 1_230,
    sharesSaves: 3_200,
    followerDelta: 410,
    aiNote: "Top performer. Courage theme resonates strongly with 3-5 cohort. Recommend repurpose as e-book.",
  },
  {
    postId: "PUB-002",
    capturedAt: "2026-12-06T04:30:00Z",
    views: 67_000,
    likes: 4_200,
    comments: 890,
    sharesSaves: 4_100,
    followerDelta: 180,
    aiNote: "Carousel saves unusually high: audience saving for repeat reads. Consider printable version.",
  },
  {
    postId: "PUB-003",
    capturedAt: "2026-12-08T02:30:00Z",
    views: 8_400,
    likes: 0,
    comments: 0,
    sharesSaves: 0,
    followerDelta: 22,
    aiNote:
      "Streams tracking 3x baseline. 11-min story holds full listen-through. Low drop-off at 8-min mark.",
  },
];

export const SEED_BRANDS = [
  {
    name: "Bookworm India",
    category: "Books / Publishing",
    nicheFitScore: 9.2,
    firstContactDate: "2026-11-10",
    pipelineStatus: "NEGOTIATING",
    dealValueInr: 85_000,
    commissionPercent: 15,
    nextFollowUpDue: "2026-12-05",
    notes: "3-book series collab. Fits 3-5 age group perfectly.",
  },
  {
    name: "TinyToys Co.",
    category: "Toys",
    nicheFitScore: 8.5,
    firstContactDate: "2026-11-18",
    pipelineStatus: "PITCHED",
    dealValueInr: 55_000,
    commissionPercent: 12,
    nextFollowUpDue: "2026-12-02",
    notes: "Agent drafted pitch. Awaiting Ananya review before send.",
  },
  {
    name: "ParentFirst App",
    category: "Parenting Tech",
    nicheFitScore: 7.8,
    firstContactDate: "2026-11-22",
    pipelineStatus: "RESEARCH",
    dealValueInr: 40_000,
    commissionPercent: 10,
    nextFollowUpDue: "2026-12-08",
    notes: "Agent scoring brand fit. Launch alignment unclear.",
  },
  {
    name: "KidsLearn LMS",
    category: "Edtech",
    nicheFitScore: 6.1,
    firstContactDate: "2026-10-30",
    pipelineStatus: "SIGNED",
    dealValueInr: 120_000,
    commissionPercent: 0,
    nextFollowUpDue: null,
    notes: "3-month campaign live. First deliverable submitted Dec 1.",
  },
  {
    name: "NaturalBaby Store",
    category: "Wellness",
    nicheFitScore: 5.4,
    firstContactDate: "2026-11-25",
    pipelineStatus: "DECLINED",
    dealValueInr: 0,
    commissionPercent: 0,
    nextFollowUpDue: null,
    notes: "Niche fit too low. Agent flagged mismatch with story themes.",
  },
  {
    name: "GrowSmart Books",
    category: "Books / Publishing",
    nicheFitScore: 8.9,
    firstContactDate: "2026-11-28",
    pipelineStatus: "FOLLOW_UP",
    dealValueInr: 70_000,
    commissionPercent: 12,
    nextFollowUpDue: "2026-12-01",
    notes: "No response after pitch. Agent triggered 7-day reminder.",
  },
];
