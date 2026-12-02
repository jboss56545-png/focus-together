-- =====================================================
-- Focus Together Database Schema
-- Simple, No Invitation Codes Required
-- =====================================================

-- Enable required extensions
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- =====================================================
-- TABLES
-- =====================================================

-- User Profiles
CREATE TABLE IF NOT EXISTS public.profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    full_name TEXT NOT NULL,
    email TEXT NOT NULL,
    subject TEXT NOT NULL,
    daily_goal_hours INTEGER DEFAULT 6,
    daily_goal_questions INTEGER DEFAULT 100,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Study Groups
CREATE TABLE IF NOT EXISTS public.groups (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    description TEXT,
    group_code TEXT UNIQUE NOT NULL,
    created_by UUID NOT NULL REFERENCES auth.users(id),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Group Members
CREATE TABLE IF NOT EXISTS public.group_members (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id UUID NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    joined_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(group_id, user_id)
);

-- Study Sessions
CREATE TABLE IF NOT EXISTS public.study_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    group_id UUID NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
    duration_seconds INTEGER NOT NULL CHECK (duration_seconds >= 60),
    start_time TIMESTAMPTZ DEFAULT NOW(),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Messages
CREATE TABLE IF NOT EXISTS public.messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id UUID NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    content TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- =====================================================
-- INDEXES
-- =====================================================

CREATE INDEX IF NOT EXISTS idx_groups_code ON public.groups(group_code);
CREATE INDEX IF NOT EXISTS idx_group_members_group_id ON public.group_members(group_id);
CREATE INDEX IF NOT EXISTS idx_group_members_user_id ON public.group_members(user_id);
CREATE INDEX IF NOT EXISTS idx_study_sessions_user_id ON public.study_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_study_sessions_group_id ON public.study_sessions(group_id);
CREATE INDEX IF NOT EXISTS idx_messages_group_id ON public.messages(group_id);

-- =====================================================
-- ROW LEVEL SECURITY
-- =====================================================

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.study_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;

-- Profiles policies
CREATE POLICY "Users can view own profile"
ON public.profiles FOR SELECT
TO authenticated
USING (id = auth.uid());

CREATE POLICY "Users can view profiles in same group"
ON public.profiles FOR SELECT
TO authenticated
USING (
    EXISTS (
        SELECT 1 FROM public.group_members gm1
        JOIN public.group_members gm2 ON gm1.group_id = gm2.group_id
        WHERE gm1.user_id = auth.uid()
        AND gm2.user_id = profiles.id
    )
);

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

-- Group members policies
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

-- Messages policies
CREATE POLICY "Members can view messages"
ON public.messages FOR SELECT
TO authenticated
USING (
    EXISTS (
        SELECT 1 FROM public.group_members gm
        WHERE gm.group_id = messages.group_id
        AND gm.user_id = auth.uid()
    )
);

CREATE POLICY "Members can send messages"
ON public.messages FOR INSERT
TO authenticated
WITH CHECK (
    user_id = auth.uid() AND
    EXISTS (
        SELECT 1 FROM public.group_members gm
        WHERE gm.group_id = messages.group_id
        AND gm.user_id = auth.uid()
    )
);

-- =====================================================
-- RPC FUNCTIONS
-- =====================================================

-- Function to create study group
CREATE OR REPLACE FUNCTION public.create_study_group(
    p_name TEXT,
    p_description TEXT DEFAULT ''
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    new_group_id UUID;
    new_code TEXT;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;

    IF NULLIF(TRIM(p_name), '') IS NULL THEN
        RAISE EXCEPTION 'Group name is required';
    END IF;

    -- Generate unique group code
    new_code := UPPER(SUBSTRING(MD5(RANDOM()::TEXT || CLOCK_TIMESTAMP()::TEXT) FROM 1 FOR 6));

    -- Create group
    INSERT INTO public.groups (name, description, group_code, created_by)
    VALUES (TRIM(p_name), p_description, new_code, auth.uid())
    RETURNING id INTO new_group_id;

    -- Add creator as member
    INSERT INTO public.group_members (group_id, user_id)
    VALUES (new_group_id, auth.uid());

    RETURN new_group_id;
END;
$$;

-- Function to join group with code
CREATE OR REPLACE FUNCTION public.join_group_with_code(
    p_user_id UUID,
    p_group_code TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_group RECORD;
BEGIN
    -- Get group by code
    SELECT * INTO v_group
    FROM public.groups
    WHERE group_code = UPPER(p_group_code);
    
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Invalid group code';
    END IF;
    
    -- Check if user already in a group
    IF EXISTS (SELECT 1 FROM public.group_members WHERE user_id = p_user_id) THEN
        RAISE EXCEPTION 'User already belongs to a group';
    END IF;
    
    -- Add user to group
    INSERT INTO public.group_members (group_id, user_id)
    VALUES (v_group.id, p_user_id);
END;
$$;

-- =====================================================
-- FUNCTION PERMISSIONS
-- =====================================================

REVOKE ALL ON FUNCTION public.create_study_group(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_study_group(TEXT, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.join_group_with_code(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.join_group_with_code(UUID, TEXT) TO authenticated;

-- =====================================================
-- TRIGGER: Auto-create profile on signup
-- =====================================================

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
    INSERT INTO public.profiles (id, full_name, email, subject, daily_goal_hours)
    VALUES (
        NEW.id,
        COALESCE(NEW.raw_user_meta_data->>'full_name', 'User'),
        NEW.email,
        COALESCE(NEW.raw_user_meta_data->>'subject', 'General'),
        COALESCE((NEW.raw_user_meta_data->>'daily_goal_hours')::INTEGER, 6)
    );
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- =====================================================
-- DATABASE SETUP COMPLETE
-- =====================================================
