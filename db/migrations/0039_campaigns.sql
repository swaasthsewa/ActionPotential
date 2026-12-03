-- 0039: campaigns, their waves and their members (CR-02 tasks W2-H1 and W2-H2; CR2-R27.1, CR2-R27.2, CR2-R27.3, CR2-P4;
-- design "Campaigns"). Forward-only. Runs before 0040, 0041, 0043, 0044 and 0047 on a fresh database, and after them on a
-- database that already had them, so it depends on nothing they add.
--   * campaigns (tenant table): an owner's campaign. The audience is the filter (jsonb: eventId, tag and stage, each optional)
--     plus the purpose and the channel, which the Consent_Gate is asked for; the template is one subject (email only) and one
--     body, written by the owner. created_by is the member who made it. A campaign is not edited or deleted by the App:
--     ap_app may read and insert only. UNIQUE (workspace_id, id) lets the waves, the members and drafts refer to a campaign of
--     their own workspace only.
--   * campaign_waves (tenant table): one launch of the campaign. wave is 1, 2, 3 ... per campaign, unique, so a double submit
--     of "Launch wave 2" cannot make two waves (the App also takes a transaction-scoped advisory lock on the campaign, so the
--     second submit waits and then finds the wave). drafted, excluded and queued are the counts at launch: drafts made,
--     people recorded as excluded, and eligible people left for a later wave (a wave drafts at most 100 people). Written once.
--   * campaign_members (tenant table): every person a wave looked at, with their eligibility at launch. The audience is
--     recomputed through eligibleAudience when the wave launches, so a person who withdrew after the preview is excluded
--     (CR2-P4). eligible: composeDraft made their campaign draft (draft_id); excluded: no draft, with the one reason
--     (eligibleAudience's no_basis, withdrawn, minor, no_channel or clear_no, or composeDraft's own refusal: injection,
--     number_check or budget). A person is eligible at most once per campaign (campaign_members_one_draft_idx), so a later wave
--     never drafts them again. Holds ids and reasons only, no name, contact or text. Written once.
--   * campaign_members_guard (BEFORE INSERT, runs as the caller, so forced RLS applies to its reads): the person must be a row
--     of the member row's own workspace; an eligible row must name a draft of that workspace, of that person, of this campaign
--     and of origin campaign; an excluded row names no draft. So no excluded person can be recorded with a campaign draft.
--     campaigns_guard and campaign_waves_guard check that created_by and launched_by are members of the row's workspace.
--   * drafts.campaign_id (0038) gets its foreign key: (workspace_id, campaign_id) references campaigns (workspace_id, id), so a
--     draft can name only a campaign of its own workspace. NOT VALID: rows from before this migration are not checked (the App
--     makes campaign drafts only through these pages); every new or changed row is.
--   * draft_id references drafts ON DELETE SET NULL: erase_person deletes the person's drafts, and the member row then keeps
--     only the ids and the reason. erase_person (last replaced in 0041) is not replaced here; ap_eraser gets SELECT and DELETE
--     on campaign_members so a later replacement can delete the erased person's member rows.
--   * purge_demo_workspace and ops_storage_bytes are not replaced here: 0044 restates them last, and Z0 adds these tables to
--     its two lists (campaign_members and campaign_waves before drafts, people and members; campaigns after drafts and before
--     members). ap_demo_purger and ap_ops_definer get their grants here.
-- No SECURITY DEFINER function is added.

SET ROLE ap_migrator;

CREATE TABLE campaigns (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  filter jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(filter) = 'object' AND octet_length(filter::text) <= 1024),
  purpose text NOT NULL CHECK (purpose IN ('follow_up', 'marketing_email', 'marketing_whatsapp', 'event_updates', 'admissions_updates')),
  channel text NOT NULL CHECK (channel IN ('whatsapp', 'email')),
  template_subject text CHECK (template_subject IS NULL OR char_length(btrim(template_subject)) BETWEEN 1 AND 200),
  template_body text NOT NULL CHECK (char_length(btrim(template_body)) BETWEEN 1 AND 2000),
  created_by uuid NOT NULL REFERENCES members (id),
  created_at timestamptz NOT NULL,
  CONSTRAINT campaigns_subject_email_only CHECK (template_subject IS NULL OR channel = 'email'),
  CONSTRAINT campaigns_workspace_id_key UNIQUE (workspace_id, id)
);
ALTER TABLE campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE campaigns FORCE ROW LEVEL SECURITY;
CREATE POLICY campaigns_workspace_isolation ON campaigns
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
-- The /campaigns list, newest first.
CREATE INDEX campaigns_list_idx ON campaigns (workspace_id, created_at DESC);

CREATE TABLE campaign_waves (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  campaign_id uuid NOT NULL,
  wave integer NOT NULL CHECK (wave BETWEEN 1 AND 1000),
  launched_at timestamptz NOT NULL,
  launched_by uuid NOT NULL REFERENCES members (id),
  drafted integer NOT NULL CHECK (drafted BETWEEN 0 AND 100),
  excluded integer NOT NULL CHECK (excluded >= 0),
  queued integer NOT NULL CHECK (queued >= 0),
  CONSTRAINT campaign_waves_campaign_fk FOREIGN KEY (workspace_id, campaign_id) REFERENCES campaigns (workspace_id, id),
  CONSTRAINT campaign_waves_number_key UNIQUE (campaign_id, wave),
  CONSTRAINT campaign_waves_workspace_key UNIQUE (workspace_id, campaign_id, wave)
);
ALTER TABLE campaign_waves ENABLE ROW LEVEL SECURITY;
ALTER TABLE campaign_waves FORCE ROW LEVEL SECURITY;
CREATE POLICY campaign_waves_workspace_isolation ON campaign_waves
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

CREATE TABLE campaign_members (
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  campaign_id uuid NOT NULL,
  wave integer NOT NULL,
  person_id uuid NOT NULL REFERENCES people (id),
  eligibility text NOT NULL CHECK (eligibility IN ('eligible', 'excluded')),
  reason text CHECK (reason IS NULL OR reason IN ('no_basis', 'withdrawn', 'minor', 'no_channel', 'clear_no', 'injection', 'number_check', 'budget')),
  draft_id uuid REFERENCES drafts (id) ON DELETE SET NULL,
  recorded_at timestamptz NOT NULL,
  PRIMARY KEY (campaign_id, wave, person_id),
  CONSTRAINT campaign_members_wave_fk FOREIGN KEY (workspace_id, campaign_id, wave) REFERENCES campaign_waves (workspace_id, campaign_id, wave),
  -- An eligible member has no reason; an excluded member has exactly one.
  CONSTRAINT campaign_members_reason_pair CHECK ((eligibility = 'eligible') = (reason IS NULL)),
  -- An excluded member never has a draft (CR2-P4).
  CONSTRAINT campaign_members_excluded_no_draft CHECK (eligibility = 'eligible' OR draft_id IS NULL)
);
ALTER TABLE campaign_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE campaign_members FORCE ROW LEVEL SECURITY;
CREATE POLICY campaign_members_workspace_isolation ON campaign_members
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
-- One campaign draft per person per campaign, whatever the wave.
CREATE UNIQUE INDEX campaign_members_one_draft_idx ON campaign_members (campaign_id, person_id) WHERE eligibility = 'eligible';
-- A person's member rows (erasure).
CREATE INDEX campaign_members_person_idx ON campaign_members (workspace_id, person_id);
CREATE INDEX campaign_members_draft_idx ON campaign_members (draft_id) WHERE draft_id IS NOT NULL;

CREATE FUNCTION campaigns_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM 1 FROM public.members m WHERE m.id = NEW.created_by AND m.workspace_id = NEW.workspace_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'campaign: the creator is not a member of this workspace' USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER campaigns_guard BEFORE INSERT ON campaigns
  FOR EACH ROW EXECUTE FUNCTION campaigns_guard();

CREATE FUNCTION campaign_waves_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM 1 FROM public.members m WHERE m.id = NEW.launched_by AND m.workspace_id = NEW.workspace_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'campaign wave: the member is not in this workspace' USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER campaign_waves_guard BEFORE INSERT ON campaign_waves
  FOR EACH ROW EXECUTE FUNCTION campaign_waves_guard();

CREATE FUNCTION campaign_members_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM 1 FROM public.people p WHERE p.id = NEW.person_id AND p.workspace_id = NEW.workspace_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'campaign member: the person is not in this workspace' USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF NEW.eligibility = 'eligible' THEN
    PERFORM 1 FROM public.drafts d
    WHERE d.id = NEW.draft_id AND d.workspace_id = NEW.workspace_id AND d.person_id = NEW.person_id
      AND d.campaign_id = NEW.campaign_id AND d.origin = 'campaign';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'campaign member: an eligible person needs their own campaign draft' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER campaign_members_guard BEFORE INSERT ON campaign_members
  FOR EACH ROW EXECUTE FUNCTION campaign_members_guard();

-- drafts.campaign_id (0038): a draft names only a campaign of its own workspace.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'drafts_campaign_fk' AND conrelid = 'public.drafts'::regclass) THEN
    ALTER TABLE drafts ADD CONSTRAINT drafts_campaign_fk
      FOREIGN KEY (workspace_id, campaign_id) REFERENCES campaigns (workspace_id, id) NOT VALID;
  END IF;
END
$$;

-- The App reads and adds; nothing is updated or deleted by it.
GRANT SELECT, INSERT ON campaigns TO ap_app;
GRANT SELECT, INSERT ON campaign_waves TO ap_app;
GRANT SELECT, INSERT ON campaign_members TO ap_app;
-- The demo purge (0044's list, by request to Z0) and the operator's storage figure.
GRANT SELECT, DELETE ON campaigns, campaign_waves, campaign_members TO ap_demo_purger;
GRANT SELECT ON campaigns, campaign_waves, campaign_members TO ap_ops_definer;
-- A later erase_person replacement (by request to Z0) deletes the erased person's member rows.
GRANT SELECT, DELETE ON campaign_members TO ap_eraser;

RESET ROLE;
