export type User = {
  id: string;
  email: string;
  password_hash: string | null;
  google_sub: string | null;
  email_verified: boolean;
  created_at: string;
  token_balance: number;
  deleted_at?: string | null;
  credit_unit?: "usd_cent" | null;
  plan?: "standard" | "plus" | "pro" | null;
  plan_interval?: "month" | "year" | null;
  plan_status?: "active" | "past_due" | "canceled" | null;
  stripe_customer_id?: string | null;
  stripe_subscription_id?: string | null;
  cycle_credits?: number | null;
  cycle_ends_at?: string | null;
  next_drip_at?: string | null;
  drips_left?: number | null;
  billing_frozen?: boolean | null;
};

export type SessionDoc = { id: string; user_id: string; expires_at: string };
export type TokenDoc = { id: string; user_id: string; token_hash: string; expires_at: string };
export type JobStatus = "queued" | "running" | "done" | "error";
export type JobStage = "queued" | "preparing" | "generating" | "saving" | "done" | "error";
export type MediaKind = "image" | "video";

export type Job = {
  id: string;
  user_id: string;
  status: JobStatus;
  stage: JobStage;
  progress: number;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  timeout_seconds: number;
  prompt: string;
  workflow: string;
  kind: MediaKind;
  seed: number;
  image_asset_id: string | null;
  video_asset_id: string | null;
  video_asset_ids?: string[] | null;
  width: number | null;
  height: number | null;
  duration_seconds?: number | null;
  aspect_ratio?: string | null;
  last_image_asset_id?: string | null;
  reference_asset_ids?: string[] | null;
  fps?: number | null;
  steps?: number | null;
  cfg?: number | null;
  upsampler?: boolean | null;
  pod_id: string | null;
  asset_id: string | null;
  error: string | null;
  pod_path: string | null;
  mode: "auto" | "manual";
  token_cost: number;
  tokens_state: "held" | "spent" | "refunded";
  project_id?: string | null;
  shot_id?: string | null;
  provider?: string | null;
  remote_model?: string | null;
  cost_usd?: number | null;
  price_usd?: number | null;
  resolution?: string | null;
  quality?: string | null;
  render_mode?: string | null;
  audio?: boolean | null;
  output_format?: string | null;
  remote_task_id?: string | null;
  remote_result_url?: string | null;
  remote_cost?: number | null;
};

export type Asset = {
  id: string;
  user_id: string;
  created_at: string;
  object_name: string;
  content_type: string;
  job_id: string;
  kind: MediaKind;
  workflow: string;
  prompt: string;
  mode: "auto" | "manual";
  deleted_at?: string | null;
  archived_at?: string | null;
  featured_at?: string | null;
  tags?: string[];
  folder?: string | null;
  last_frame_asset_id?: string | null;
  parent_asset_id?: string | null;
  project_id?: string | null;
  shot_id?: string | null;
};

export type Character = {
  id: string;
  user_id: string;
  name: string;
  visual_description: string;
  hero_asset_id: string | null;
  ref_asset_ids: string[];
  status: "draft" | "ready";
  created_at: string;
};

export type Project = {
  id: string;
  user_id: string;
  title: string;
  premise: string;
  style_preset: string;
  aspect_ratio: string;
  character_ids: string[];
  video_workflow: string;
  motion_asset_id: string | null;
  final_asset_id: string | null;
  status: "draft" | "planned" | "rendering" | "done";
  created_at: string;
  updated_at: string;
};

export type Shot = {
  id: string;
  project_id: string;
  user_id: string;
  order_index: number;
  prompt: string;
  camera_move: string;
  duration_sec: number;
  character_tags: string[];
  first_frame_asset_id: string | null;
  last_frame_asset_id: string | null;
  video_asset_id: string | null;
  keyframe_job_id: string | null;
  video_job_id: string | null;
  status: "planned" | "keyframe_ready" | "rendering" | "done" | "failed";
};

export function isCommunityAsset(asset: Asset): boolean {
  return (asset.kind === "image" || asset.kind === "video") && !asset.deleted_at && !asset.archived_at && asset.workflow !== "referencia" && asset.workflow !== "ultimo_quadro";
}

export function compareCommunity(a: Asset, b: Asset): number {
  const aOn = Boolean(a.featured_at);
  const bOn = Boolean(b.featured_at);
  if (aOn !== bOn) return aOn ? -1 : 1;
  if (a.featured_at && b.featured_at && a.featured_at !== b.featured_at) return a.featured_at < b.featured_at ? 1 : -1;
  return a.created_at < b.created_at ? 1 : -1;
}

export type TokenReason = "geracao" | "estorno" | "credito_manual" | "assinatura" | "ciclo_expirado" | "recarga";

export type TokenAdjustment = {
  userId: string;
  delta: number;
  at: string;
  reason: TokenReason;
  jobId: string | null;
  note: string;
};

export type Pod = {
  id: string;
  name: string;
  enabled: boolean;
  base_url: string;
  token_secret: string;
  max_concurrent: number;
  workflows: string[];
  image_timeout_seconds: number;
  video_timeout_seconds: number;
};

export type TokenKind = "email_verify" | "password_reset";
export type Claim = "claimed" | "busy" | "skip" | "missing";

export type Store = {
  findUserByEmail(email: string): Promise<User | null>;
  findUserById(id: string): Promise<User | null>;
  findUserByGoogleSub(sub: string): Promise<User | null>;
  findUserByStripeCustomer(customerId: string): Promise<User | null>;
  saveUser(user: User): Promise<void>;
  deleteUser(id: string): Promise<void>;
  listUsers(): Promise<User[]>;
  listAllJobs(): Promise<Job[]>;
  listCreditUserIds(): Promise<string[]>;
  readPlatform(): Promise<unknown>;
  savePlatform(doc: unknown): Promise<void>;
  saveSession(session: SessionDoc): Promise<void>;
  findSession(id: string): Promise<SessionDoc | null>;
  deleteSession(id: string): Promise<void>;
  saveToken(kind: TokenKind, doc: TokenDoc): Promise<void>;
  findToken(kind: TokenKind, tokenHash: string): Promise<TokenDoc | null>;
  deleteToken(kind: TokenKind, id: string): Promise<void>;
  saveJob(job: Job): Promise<void>;
  findJob(id: string): Promise<Job | null>;
  findJobByRemoteTask(taskUUID: string): Promise<Job | null>;
  listJobs(userId: string): Promise<Job[]>;
  hasBillingEvent(id: string): Promise<boolean>;
  saveBillingEvent(id: string): Promise<void>;
  saveAsset(asset: Asset): Promise<void>;
  findAsset(id: string): Promise<Asset | null>;
  listAssets(userId: string): Promise<Asset[]>;
  listRecentImages(limit: number): Promise<Asset[]>;
  listExpiredAssets(beforeIso: string): Promise<Asset[]>;
  deleteAsset(id: string): Promise<void>;
  adjustTokens(input: TokenAdjustment): Promise<{ balance: number } | { error: "insuficiente" | "ausente" }>;
  savePod(pod: Pod): Promise<void>;
  listPods(): Promise<Pod[]>;
  claimJob(jobId: string, podId: string, maxConcurrent: number): Promise<Claim>;
  saveCharacter(character: Character): Promise<void>;
  findCharacter(id: string): Promise<Character | null>;
  listCharacters(userId: string): Promise<Character[]>;
  deleteCharacter(id: string): Promise<void>;
  saveProject(project: Project): Promise<void>;
  findProject(id: string): Promise<Project | null>;
  listProjects(userId: string): Promise<Project[]>;
  saveShot(shot: Shot): Promise<void>;
  findShot(id: string): Promise<Shot | null>;
  listShots(projectId: string): Promise<Shot[]>;
  deleteShot(id: string): Promise<void>;
};

export function memoryStore(): Store {
  const users: User[] = [];
  const sessions: SessionDoc[] = [];
  const tokens: Record<TokenKind, TokenDoc[]> = { email_verify: [], password_reset: [] };
  const jobs: Job[] = [];
  const assets: Asset[] = [];
  const pods: Pod[] = [];
  const characters: Character[] = [];
  const projects: Project[] = [];
  const shots: Shot[] = [];
  const credits = new Set<string>();
  const billingEvents = new Set<string>();
  let platform: unknown = null;
  return {
    async findUserByEmail(email) {
      return users.find((user) => user.email === email) ?? null;
    },
    async findUserById(id) {
      return users.find((user) => user.id === id) ?? null;
    },
    async findUserByGoogleSub(sub) {
      return users.find((user) => user.google_sub === sub) ?? null;
    },
    async findUserByStripeCustomer(customerId) {
      return users.find((user) => user.stripe_customer_id === customerId) ?? null;
    },
    async saveUser(user) {
      const index = users.findIndex((item) => item.id === user.id);
      if (index >= 0) users[index] = user;
      else users.push(user);
    },
    async deleteUser(id) {
      const index = users.findIndex((user) => user.id === id);
      if (index >= 0) users.splice(index, 1);
    },
    async listUsers() {
      return users.map((user) => ({ ...user }));
    },
    async listAllJobs() {
      return jobs.map((job) => ({ ...job }));
    },
    async listCreditUserIds() {
      return [...credits];
    },
    async readPlatform() {
      return platform;
    },
    async savePlatform(doc) {
      platform = doc;
    },
    async saveSession(session) {
      sessions.push(session);
    },
    async findSession(id) {
      return sessions.find((session) => session.id === id) ?? null;
    },
    async deleteSession(id) {
      const index = sessions.findIndex((session) => session.id === id);
      if (index >= 0) sessions.splice(index, 1);
    },
    async saveToken(kind, doc) {
      tokens[kind].push(doc);
    },
    async findToken(kind, tokenHash) {
      return tokens[kind].find((doc) => doc.token_hash === tokenHash) ?? null;
    },
    async deleteToken(kind, id) {
      const index = tokens[kind].findIndex((doc) => doc.id === id);
      if (index >= 0) tokens[kind].splice(index, 1);
    },
    async saveJob(job) {
      const index = jobs.findIndex((item) => item.id === job.id);
      if (index >= 0) jobs[index] = job;
      else jobs.push(job);
    },
    async findJob(id) {
      return jobs.find((job) => job.id === id) ?? null;
    },
    async findJobByRemoteTask(taskUUID) {
      return jobs.find((job) => job.remote_task_id === taskUUID) ?? null;
    },
    async hasBillingEvent(id) {
      return billingEvents.has(id);
    },
    async saveBillingEvent(id) {
      billingEvents.add(id);
    },
    async listJobs(userId) {
      return jobs.filter((job) => job.user_id === userId).sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).slice(0, 80);
    },
    async saveAsset(asset) {
      const index = assets.findIndex((item) => item.id === asset.id);
      if (index >= 0) assets[index] = asset;
      else assets.push(asset);
    },
    async findAsset(id) {
      return assets.find((asset) => asset.id === id) ?? null;
    },
    async listAssets(userId) {
      return assets.filter((asset) => asset.user_id === userId).sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).slice(0, 400);
    },
    async listRecentImages(limit) {
      return assets.filter(isCommunityAsset).sort(compareCommunity).slice(0, limit);
    },
    async listExpiredAssets(beforeIso) {
      return assets.filter((asset) => asset.deleted_at && asset.deleted_at <= beforeIso);
    },
    async deleteAsset(id) {
      const index = assets.findIndex((asset) => asset.id === id);
      if (index >= 0) assets.splice(index, 1);
    },
    async adjustTokens(input) {
      const user = users.find((item) => item.id === input.userId);
      if (!user) return { error: "ausente" };
      const balance = user.token_balance ?? 0;
      if (input.delta < 0 && balance + input.delta < 0) return { error: "insuficiente" };
      user.token_balance = balance + input.delta;
      if (input.delta < 0) user.cycle_credits = Math.max(0, (user.cycle_credits ?? 0) + input.delta);
      if (input.reason === "credito_manual" || input.reason === "assinatura" || input.reason === "recarga") credits.add(user.id);
      return { balance: user.token_balance };
    },
    async savePod(pod) {
      const index = pods.findIndex((item) => item.id === pod.id);
      if (index >= 0) pods[index] = pod;
      else pods.push(pod);
    },
    async listPods() {
      return pods.map((pod) => ({ ...pod, workflows: [...pod.workflows] }));
    },
    async claimJob(jobId, podId, maxConcurrent) {
      const job = jobs.find((item) => item.id === jobId);
      if (!job) return "missing";
      if (job.status !== "queued") return "skip";
      const running = jobs.filter((item) => item.pod_id === podId && item.status === "running").length;
      if (running >= maxConcurrent) return "busy";
      job.status = "running";
      job.stage = "preparing";
      job.progress = 15;
      job.pod_id = podId;
      return "claimed";
    },
    async saveCharacter(character) {
      const index = characters.findIndex((item) => item.id === character.id);
      if (index >= 0) characters[index] = character;
      else characters.push(character);
    },
    async findCharacter(id) {
      return characters.find((item) => item.id === id) ?? null;
    },
    async listCharacters(userId) {
      return characters.filter((item) => item.user_id === userId).sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
    },
    async deleteCharacter(id) {
      const index = characters.findIndex((item) => item.id === id);
      if (index >= 0) characters.splice(index, 1);
    },
    async saveProject(project) {
      const index = projects.findIndex((item) => item.id === project.id);
      if (index >= 0) projects[index] = project;
      else projects.push(project);
    },
    async findProject(id) {
      return projects.find((item) => item.id === id) ?? null;
    },
    async listProjects(userId) {
      return projects.filter((item) => item.user_id === userId).sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1));
    },
    async saveShot(shot) {
      const index = shots.findIndex((item) => item.id === shot.id);
      if (index >= 0) shots[index] = shot;
      else shots.push(shot);
    },
    async findShot(id) {
      return shots.find((item) => item.id === id) ?? null;
    },
    async listShots(projectId) {
      return shots.filter((item) => item.project_id === projectId).sort((a, b) => a.order_index - b.order_index);
    },
    async deleteShot(id) {
      const index = shots.findIndex((item) => item.id === id);
      if (index >= 0) shots.splice(index, 1);
    },
  };
}
