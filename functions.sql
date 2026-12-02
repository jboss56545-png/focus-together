-- =====================================================
-- Focus Together Database Schema & Functions
-- PostgreSQL with Row Level Security
-- =====================================================

-- Enable required extensions
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- =====================================================
-- TABLES
-- =====================================================

-- 1. Study Groups
CREATE TABLE IF NOT EXISTS public.groups (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    description TEXT,
    max_members INTEGER NOT NULL DEFAULT 20
        CHECK (max_members BETWEEN 1 AND 20),
    created_by UUID NOT NULL REFERENCES auth.users(id),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 2. Group Members
CREATE TABLE IF NOT EXISTS public.group_members (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id UUID NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    role TEXT NOT NULL DEFAULT 'member'
        CHECK (role IN ('owner', 'admin', 'member')),
    joined_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(group_id, user_id)
);

-- 3. Invitations
CREATE TABLE IF NOT EXISTS public.invitations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id UUID NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
    invite_code TEXT UNIQUE NOT NULL,
    created_by UUID NOT NULL REFERENCES auth.users(id),
    expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '7 days'),
    max_uses INTEGER NOT NULL DEFAULT 5,
    uses INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 4. Study Sessions
CREATE TABLE IF NOT EXISTS public.study_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    group_id UUID NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
    duration_seconds INTEGER NOT NULL CHECK (duration_seconds >= 60),
    start_time TIMESTAMPTZ DEFAULT NOW(),
    notes TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 5. Challenges
CREATE TABLE IF NOT EXISTS public.challenges (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id UUID NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
    created_by UUID NOT NULL REFERENCES auth.users(id),
    title VARCHAR(255) NOT NULL,
    description TEXT,
    target_hours INTEGER NOT NULL CHECK (target_hours > 0),
    end_date DATE NOT NULL,
    completed BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- =====================================================
-- INDEXES
-- =====================================================

CREATE INDEX IF NOT EXISTS idx_group_members_group_id ON public.group_members(group_id);
CREATE INDEX IF NOT EXISTS idx_group_members_user_id ON public.group_members(user_id);
CREATE INDEX IF NOT EXISTS idx_invitations_code ON public.invitations(invite_code);
CREATE INDEX IF NOT EXISTS idx_invitations_group_id ON public.invitations(group_id);
CREATE INDEX IF NOT EXISTS idx_study_sessions_user_id ON public.study_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_study_sessions_group_id ON public.study_sessions(group_id);
CREATE INDEX IF NOT EXISTS idx_study_sessions_start_time ON public.study_sessions(start_time);
CREATE INDEX IF NOT EXISTS idx_challenges_group_id ON public.challenges(group_id);
CREATE INDEX IF NOT EXISTS idx_challenges_end_date ON public.challenges(end_date);

-- =====================================================
-- ROW LEVEL SECURITY
-- =====================================================

ALTER TABLE public.groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.study_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.challenges ENABLE ROW LEVEL SECURITY;

-- Groups policies
CREATE POLICY "Members can view their groups"
ON public.groups FOR SELECT
TO authenticated
USING (
    EXISTS (
        SELECT 1 FROM public.group_members gm
        WHERE gm.group_id = groups.id
        AND gm.user_id = auth.uid()
    )
);

-- Member visibility
CREATE POLICY "Members can view group members"
ON public.group_members FOR SELECT
TO authenticated
USING (
    EXISTS (
        SELECT 1 FROM public.group_members gm
        WHERE gm.group_id = group_members.group_id
        AND gm.user_id = auth.uid()
    )
);

-- Invitation visibility for group admins
CREATE POLICY "Admins can view invitations"
ON public.invitations FOR SELECT
TO authenticated
USING (
    EXISTS (
        SELECT 1 FROM public.group_members gm
        WHERE gm.group_id = invitations.group_id
        AND gm.user_id = auth.uid()
        AND gm.role IN ('owner', 'admin')
    )
);

-- Study sessions policies
CREATE POLICY "Users can view own sessions"
ON public.study_sessions FOR SELECT
TO authenticated
USING (user_id = auth.uid());

CREATE POLICY "Users can view group sessions"
ON public.study_sessions FOR SELECT
TO authenticated
USING (
    EXISTS (
        SELECT 1 FROM public.group_members gm
        WHERE gm.group_id = study_sessions.group_id
        AND gm.user_id = auth.uid()
    )
);

CREATE POLICY "Users can insert own sessions"
ON public.study_sessions FOR INSERT
TO authenticated
WITH CHECK (
    user_id = auth.uid() AND
    EXISTS (
        SELECT 1 FROM public.group_members gm
        WHERE gm.group_id = study_sessions.group_id
        AND gm.user_id = auth.uid()
    )
);

-- Challenges policies
CREATE POLICY "Members can view challenges"
ON public.challenges FOR SELECT
TO authenticated
USING (
    EXISTS (
        SELECT 1 FROM public.group_members gm
        WHERE gm.group_id = challenges.group_id
        AND gm.user_id = auth.uid()
    )
);

CREATE POLICY "Members can create challenges"
ON public.challenges FOR INSERT
TO authenticated
WITH CHECK (
    created_by = auth.uid() AND
    EXISTS (
        SELECT 1 FROM public.group_members gm
        WHERE gm.group_id = challenges.group_id
        AND gm.user_id = auth.uid()
    )
);

-- =====================================================
-- SECURE RPC FUNCTIONS
-- =====================================================

-- Function to setup first owner (atomic operation)
CREATE OR REPLACE FUNCTION public.setup_first_owner(
    p_user_id UUID,
    p_group_name TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_group_count INTEGER;
    v_group_id UUID;
BEGIN
    -- Check if user is authenticated
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;
    
    -- Atomic check: ensure no groups exist
    SELECT COUNT(*) INTO v_group_count FROM public.groups;
    
    IF v_group_count > 0 THEN
        RAISE EXCEPTION 'A study group already exists. Use invitation code to join.';
    END IF;
    
    -- Validate group name
    IF NULLIF(TRIM(p_group_name), '') IS NULL THEN
        RAISE EXCEPTION 'Group name is required';
    END IF;
    
    -- Create the first group
    INSERT INTO public.groups (name, description, max_members, created_by)
    VALUES (TRIM(p_group_name), 'Welcome to our study community!', 20, p_user_id)
    RETURNING id INTO v_group_id;
    
    -- Add user as owner
    INSERT INTO public.group_members (group_id, user_id, role)
    VALUES (v_group_id, p_user_id, 'owner');
    
    -- Generate first invite code
    PERFORM public.generate_invite_code(v_group_id);
END;
$$;

-- Function to create study group (for future use if needed)
CREATE OR REPLACE FUNCTION public.create_study_group(
    p_name TEXT,
    p_description TEXT DEFAULT 'Welcome to our study community!'
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    new_group_id UUID;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;

    IF NULLIF(TRIM(p_name), '') IS NULL THEN
        RAISE EXCEPTION 'Group name is required';
    END IF;

    INSERT INTO public.groups (
        name, description, max_members, created_by
    )
    VALUES (
        TRIM(p_name), p_description, 20, auth.uid()
    )
    RETURNING id INTO new_group_id;

    INSERT INTO public.group_members (
        group_id, user_id, role
    )
    VALUES (
        new_group_id, auth.uid(), 'owner'
    );

    RETURN new_group_id;
END;
$$;

-- Function to generate invitation code
CREATE OR REPLACE FUNCTION public.generate_invite_code(
    p_group_id UUID
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    new_code TEXT;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM public.group_members
        WHERE group_id = p_group_id
        AND user_id = auth.uid()
        AND role IN ('owner', 'admin')
    ) THEN
        RAISE EXCEPTION 'Not authorized';
    END IF;

    new_code := UPPER(
        SUBSTRING(MD5(RANDOM()::TEXT || CLOCK_TIMESTAMP()::TEXT) FROM 1 FOR 8)
    );

    INSERT INTO public.invitations (
        group_id, invite_code, created_by
    )
    VALUES (
        p_group_id, new_code, auth.uid()
    );

    RETURN new_code;
END;
$$;

-- Function to join group with invite code
CREATE OR REPLACE FUNCTION public.join_group_with_invite(
    p_user_id UUID,
    p_invite_code TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_invite RECORD;
    v_member_count INTEGER;
    v_max_members INTEGER;
BEGIN
    -- Get invite details
    SELECT * INTO v_invite
    FROM public.invitations
    WHERE invite_code = UPPER(p_invite_code)
    AND expires_at > NOW()
    AND uses < max_uses;
    
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Invalid or expired invitation code';
    END IF;
    
    -- Check if user already in a group
    IF EXISTS (SELECT 1 FROM public.group_members WHERE user_id = p_user_id) THEN
        RAISE EXCEPTION 'User already belongs to a group';
    END IF;
    
    -- Check group capacity
    SELECT COUNT(*), g.max_members INTO v_member_count, v_max_members
    FROM public.group_members gm
    JOIN public.groups g ON g.id = gm.group_id
    WHERE gm.group_id = v_invite.group_id
    GROUP BY g.max_members;
    
    IF v_member_count >= COALESCE(v_max_members, 20) THEN
        RAISE EXCEPTION 'Group has reached maximum capacity';
    END IF;
    
    -- Add user to group
    INSERT INTO public.group_members (group_id, user_id, role)
    VALUES (v_invite.group_id, p_user_id, 'member');
    
    -- Increment invite uses
    UPDATE public.invitations
    SET uses = uses + 1
    WHERE id = v_invite.id;
END;
$$;

-- =====================================================
-- FUNCTION PERMISSIONS
-- =====================================================

REVOKE ALL ON FUNCTION public.setup_first_owner(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.setup_first_owner(UUID, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.create_study_group(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_study_group(TEXT, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.generate_invite_code(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.generate_invite_code(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.join_group_with_invite(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.join_group_with_invite(UUID, TEXT) TO authenticated;

-- =====================================================
-- DATABASE SETUP COMPLETE
-- =====================================================
