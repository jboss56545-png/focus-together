-- =====================================================
-- Additional Functions for Focus Together Schema
-- =====================================================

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

-- Grant execute permission
REVOKE ALL ON FUNCTION public.join_group_with_invite(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.join_group_with_invite(UUID, TEXT) TO authenticated;

-- Create study_sessions table if not exists
CREATE TABLE IF NOT EXISTS public.study_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    group_id UUID NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
    duration_seconds INTEGER NOT NULL CHECK (duration_seconds >= 60),
    start_time TIMESTAMPTZ DEFAULT NOW(),
    notes TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Create challenges table if not exists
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

-- Enable RLS on new tables
ALTER TABLE public.study_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.challenges ENABLE ROW LEVEL SECURITY;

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

-- Create indexes
CREATE INDEX IF NOT EXISTS idx_study_sessions_user_id ON public.study_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_study_sessions_group_id ON public.study_sessions(group_id);
CREATE INDEX IF NOT EXISTS idx_study_sessions_start_time ON public.study_sessions(start_time);
CREATE INDEX IF NOT EXISTS idx_challenges_group_id ON public.challenges(group_id);
CREATE INDEX IF NOT EXISTS idx_challenges_end_date ON public.challenges(end_date);

-- DATABASE SETUP COMPLETE
