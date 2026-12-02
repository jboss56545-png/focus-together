-- =====================================================
-- StudySync Database Schema & Functions
-- PostgreSQL with Row Level Security
-- =====================================================

-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- =====================================================
-- TABLES
-- =====================================================

-- Groups table
CREATE TABLE IF NOT EXISTS groups (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name VARCHAR(255) NOT NULL,
    description TEXT,
    max_members INTEGER DEFAULT 20,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Profiles table (extends auth.users)
CREATE TABLE IF NOT EXISTS profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    full_name VARCHAR(255) NOT NULL,
    email VARCHAR(255) NOT NULL,
    group_id UUID REFERENCES groups(id),
    daily_target_minutes INTEGER DEFAULT 60,
    avatar_url TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Invite codes table
CREATE TABLE IF NOT EXISTS invite_codes (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    code VARCHAR(50) UNIQUE NOT NULL,
    group_id UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    created_by UUID REFERENCES auth.users(id),
    used BOOLEAN DEFAULT FALSE,
    used_by UUID REFERENCES auth.users(id),
    expires_at TIMESTAMP WITH TIME ZONE DEFAULT (NOW() + INTERVAL '30 days'),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Study sessions table
CREATE TABLE IF NOT EXISTS study_sessions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    group_id UUID NOT NULL REFERENCES groups(id),
    duration_seconds INTEGER NOT NULL CHECK (duration_seconds > 0),
    start_time TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    notes TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Challenges table
CREATE TABLE IF NOT EXISTS challenges (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    group_id UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    created_by UUID NOT NULL REFERENCES profiles(id),
    title VARCHAR(255) NOT NULL,
    description TEXT,
    target_hours INTEGER NOT NULL CHECK (target_hours > 0),
    end_date DATE NOT NULL,
    completed BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Challenge progress table
CREATE TABLE IF NOT EXISTS challenge_progress (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    challenge_id UUID NOT NULL REFERENCES challenges(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    hours_completed DECIMAL(10,2) DEFAULT 0,
    completed BOOLEAN DEFAULT FALSE,
    completed_at TIMESTAMP WITH TIME ZONE,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    UNIQUE(challenge_id, user_id)
);

-- =====================================================
-- INDEXES
-- =====================================================

CREATE INDEX IF NOT EXISTS idx_profiles_group_id ON profiles(group_id);
CREATE INDEX IF NOT EXISTS idx_invite_codes_code ON invite_codes(code);
CREATE INDEX IF NOT EXISTS idx_invite_codes_group_id ON invite_codes(group_id);
CREATE INDEX IF NOT EXISTS idx_study_sessions_user_id ON study_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_study_sessions_group_id ON study_sessions(group_id);
CREATE INDEX IF NOT EXISTS idx_study_sessions_start_time ON study_sessions(start_time);
CREATE INDEX IF NOT EXISTS idx_challenges_group_id ON challenges(group_id);
CREATE INDEX IF NOT EXISTS idx_challenges_end_date ON challenges(end_date);
CREATE INDEX IF NOT EXISTS idx_challenge_progress_challenge_id ON challenge_progress(challenge_id);
CREATE INDEX IF NOT EXISTS idx_challenge_progress_user_id ON challenge_progress(user_id);

-- =====================================================
-- ROW LEVEL SECURITY POLICIES
-- =====================================================

-- Enable RLS on all tables
ALTER TABLE groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE invite_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE study_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE challenge_progress ENABLE ROW LEVEL SECURITY;

-- Groups policies
CREATE POLICY "Users can view their group"
    ON groups FOR SELECT
    USING (id IN (SELECT group_id FROM profiles WHERE id = auth.uid()));

-- Profiles policies
CREATE POLICY "Users can view own profile"
    ON profiles FOR SELECT
    USING (id = auth.uid());

CREATE POLICY "Users can view profiles in same group"
    ON profiles FOR SELECT
    USING (group_id IN (SELECT group_id FROM profiles WHERE id = auth.uid()));

CREATE POLICY "Users can update own profile"
    ON profiles FOR UPDATE
    USING (id = auth.uid())
    WITH CHECK (id = auth.uid());

-- Invite codes policies
CREATE POLICY "Users can view invites for their group"
    ON invite_codes FOR SELECT
    USING (group_id IN (SELECT group_id FROM profiles WHERE id = auth.uid()));

CREATE POLICY "Only authenticated users can validate invites"
    ON invite_codes FOR SELECT
    USING (auth.role() = 'authenticated');

-- Study sessions policies
CREATE POLICY "Users can view own sessions"
    ON study_sessions FOR SELECT
    USING (user_id = auth.uid());

CREATE POLICY "Users can view group sessions"
    ON study_sessions FOR SELECT
    USING (group_id IN (SELECT group_id FROM profiles WHERE id = auth.uid()));

CREATE POLICY "Users can insert own sessions"
    ON study_sessions FOR INSERT
    WITH CHECK (user_id = auth.uid());

CREATE POLICY "Users cannot delete sessions"
    ON study_sessions FOR DELETE
    USING (false);

-- Challenges policies
CREATE POLICY "Users can view challenges in their group"
    ON challenges FOR SELECT
    USING (group_id IN (SELECT group_id FROM profiles WHERE id = auth.uid()));

CREATE POLICY "Users can create challenges in their group"
    ON challenges FOR INSERT
    WITH CHECK (
        group_id IN (SELECT group_id FROM profiles WHERE id = auth.uid()) AND
        created_by = auth.uid()
    );

CREATE POLICY "Users can update challenges they created"
    ON challenges FOR UPDATE
    USING (created_by = auth.uid())
    WITH CHECK (created_by = auth.uid());

-- Challenge progress policies
CREATE POLICY "Users can view challenge progress"
    ON challenge_progress FOR SELECT
    USING (
        challenge_id IN (
            SELECT id FROM challenges WHERE group_id IN (
                SELECT group_id FROM profiles WHERE id = auth.uid()
            )
        )
    );

CREATE POLICY "Users can update own progress"
    ON challenge_progress FOR UPDATE
    USING (user_id = auth.uid())
    WITH CHECK (user_id = auth.uid());

-- =====================================================
-- TRIGGERS
-- =====================================================

-- Function to automatically create profile on signup
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
    INSERT INTO public.profiles (id, full_name, email)
    VALUES (
        NEW.id,
        COALESCE(NEW.raw_user_meta_data->>'full_name', 'User'),
        NEW.email
    );
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Trigger on auth.users
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Function to update timestamps
CREATE OR REPLACE FUNCTION public.update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Add triggers for updated_at
CREATE TRIGGER update_groups_updated_at
    BEFORE UPDATE ON groups
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_profiles_updated_at
    BEFORE UPDATE ON profiles
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_challenges_updated_at
    BEFORE UPDATE ON challenges
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_challenge_progress_updated_at
    BEFORE UPDATE ON challenge_progress
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- =====================================================
-- SECURE RPC FUNCTIONS
-- =====================================================

-- Function to validate invite code
CREATE OR REPLACE FUNCTION public.validate_invite_code(p_code VARCHAR)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_invite RECORD;
    v_member_count INTEGER;
    v_result JSONB;
BEGIN
    -- Get invite details
    SELECT * INTO v_invite
    FROM invite_codes
    WHERE code = UPPER(p_code)
    AND used = FALSE
    AND expires_at > NOW();
    
    IF NOT FOUND THEN
        RETURN jsonb_build_object('valid', FALSE, 'reason', 'Invalid or expired code');
    END IF;
    
    -- Check group member count
    SELECT COUNT(*) INTO v_member_count
    FROM profiles
    WHERE group_id = v_invite.group_id;
    
    -- Get max members
    DECLARE
        v_max_members INTEGER;
    BEGIN
        SELECT max_members INTO v_max_members
        FROM groups
        WHERE id = v_invite.group_id;
        
        IF v_member_count >= COALESCE(v_max_members, 20) THEN
            RETURN jsonb_build_object('valid', FALSE, 'reason', 'Group is full', 'group_full', TRUE);
        END IF;
    END;
    
    RETURN jsonb_build_object(
        'valid', TRUE,
        'group_id', v_invite.group_id,
        'group_full', FALSE
    );
END;
$$;

-- Function to redeem invite code
CREATE OR REPLACE FUNCTION public.redeem_invite_code(p_user_id UUID, p_code VARCHAR)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_invite RECORD;
    v_member_count INTEGER;
    v_max_members INTEGER;
BEGIN
    -- Get invite details
    SELECT * INTO v_invite
    FROM invite_codes
    WHERE code = UPPER(p_code)
    AND used = FALSE
    AND expires_at > NOW();
    
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Invalid or expired invitation code';
    END IF;
    
    -- Check if user already has a group
    IF EXISTS (SELECT 1 FROM profiles WHERE id = p_user_id AND group_id IS NOT NULL) THEN
        RAISE EXCEPTION 'User already belongs to a group';
    END IF;
    
    -- Check group capacity
    SELECT COUNT(*), g.max_members INTO v_member_count, v_max_members
    FROM profiles p
    JOIN groups g ON g.id = p.group_id
    WHERE p.group_id = v_invite.group_id
    GROUP BY g.max_members;
    
    IF v_member_count >= COALESCE(v_max_members, 20) THEN
        RAISE EXCEPTION 'Group has reached maximum capacity';
    END IF;
    
    -- Update profile with group
    UPDATE profiles
    SET group_id = v_invite.group_id
    WHERE id = p_user_id;
    
    -- Mark invite as used
    UPDATE invite_codes
    SET used = TRUE,
        used_by = p_user_id
    WHERE id = v_invite.id;
END;
$$;

-- Function to create study session
CREATE OR REPLACE FUNCTION public.create_study_session(
    p_user_id UUID,
    p_duration_seconds INTEGER
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_group_id UUID;
    v_session_id UUID;
BEGIN
    -- Get user's group
    SELECT group_id INTO v_group_id
    FROM profiles
    WHERE id = p_user_id;
    
    IF v_group_id IS NULL THEN
        RAISE EXCEPTION 'User does not belong to a group';
    END IF;
    
    -- Validate duration
    IF p_duration_seconds < 60 THEN
        RAISE EXCEPTION 'Minimum session duration is 60 seconds';
    END IF;
    
    -- Create session
    INSERT INTO study_sessions (user_id, group_id, duration_seconds)
    VALUES (p_user_id, v_group_id, p_duration_seconds)
    RETURNING id INTO v_session_id;
    
    -- Update challenge progress
    PERFORM public.update_challenge_progress(p_user_id, v_group_id, p_duration_seconds);
    
    RETURN v_session_id;
END;
$$;

-- Function to update challenge progress
CREATE OR REPLACE FUNCTION public.update_challenge_progress(
    p_user_id UUID,
    p_group_id UUID,
    p_duration_seconds INTEGER
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_challenge RECORD;
    v_hours_added DECIMAL(10,2);
BEGIN
    v_hours_added := p_duration_seconds / 3600.0;
    
    -- Find active challenges for the group
    FOR v_challenge IN
        SELECT id, target_hours
        FROM challenges
        WHERE group_id = p_group_id
        AND end_date >= CURRENT_DATE
        AND completed = FALSE
    LOOP
        -- Insert or update progress
        INSERT INTO challenge_progress (challenge_id, user_id, hours_completed)
        VALUES (v_challenge.id, p_user_id, v_hours_added)
        ON CONFLICT (challenge_id, user_id)
        DO UPDATE SET
            hours_completed = challenge_progress.hours_completed + EXCLUDED.hours_completed,
            updated_at = NOW();
        
        -- Check if challenge is completed
        UPDATE challenge_progress
        SET completed = TRUE,
            completed_at = NOW()
        WHERE challenge_id = v_challenge.id
        AND user_id = p_user_id
        AND hours_completed >= v_challenge.target_hours;
    END LOOP;
END;
$$;

-- Function to get user statistics
CREATE OR REPLACE FUNCTION public.get_user_stats(p_user_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_total_seconds BIGINT;
    v_total_sessions INTEGER;
    v_current_streak INTEGER;
    v_result JSONB;
BEGIN
    -- Get total study time and sessions
    SELECT COALESCE(SUM(duration_seconds), 0), COUNT(*)
    INTO v_total_seconds, v_total_sessions
    FROM study_sessions
    WHERE user_id = p_user_id;
    
    -- Calculate current streak
    WITH daily_sessions AS (
        SELECT DISTINCT DATE(start_time) as session_date
        FROM study_sessions
        WHERE user_id = p_user_id
        ORDER BY session_date DESC
    ),
    streak_calc AS (
        SELECT
            session_date,
            ROW_NUMBER() OVER (ORDER BY session_date DESC) as rn,
            session_date - (ROW_NUMBER() OVER (ORDER BY session_date DESC) - 1) * INTERVAL '1 day' as expected_date
        FROM daily_sessions
    )
    SELECT COALESCE(COUNT(*), 0) INTO v_current_streak
    FROM streak_calc
    WHERE session_date = expected_date;
    
    RETURN jsonb_build_object(
        'total_hours', ROUND(v_total_seconds / 3600.0, 2),
        'total_sessions', v_total_sessions,
        'current_streak', v_current_streak
    );
END;
$$;

-- Function to get weekly rankings
CREATE OR REPLACE FUNCTION public.get_weekly_rankings(p_group_id UUID)
RETURNS TABLE (
    user_id UUID,
    user_name VARCHAR,
    total_hours DECIMAL,
    total_sessions BIGINT,
    points INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
    RETURN QUERY
    SELECT
        p.id as user_id,
        p.full_name as user_name,
        ROUND(COALESCE(SUM(ss.duration_seconds), 0) / 3600.0, 2) as total_hours,
        COUNT(ss.id) as total_sessions,
        -- Points calculation: 10 points per hour + bonus for consistency
        CAST(
            (COALESCE(SUM(ss.duration_seconds), 0) / 360.0) +
            (COUNT(DISTINCT DATE(ss.start_time)) * 5)
        AS INTEGER) as points
    FROM profiles p
    LEFT JOIN study_sessions ss ON ss.user_id = p.id
        AND ss.start_time >= (CURRENT_DATE - INTERVAL '7 days')
    WHERE p.group_id = p_group_id
    GROUP BY p.id, p.full_name
    ORDER BY points DESC;
END;
$$;

-- Function to generate invite code
CREATE OR REPLACE FUNCTION public.generate_invite_code(p_group_id UUID, p_created_by UUID)
RETURNS VARCHAR
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_code VARCHAR;
    v_exists BOOLEAN;
BEGIN
    -- Verify user belongs to the group
    IF NOT EXISTS (SELECT 1 FROM profiles WHERE id = p_created_by AND group_id = p_group_id) THEN
        RAISE EXCEPTION 'User does not belong to this group';
    END IF;
    
    -- Generate unique code
    LOOP
        v_code := UPPER(SUBSTRING(MD5(RANDOM()::TEXT || CLOCK_TIMESTAMP()::TEXT) FROM 1 FOR 8));
        
        SELECT EXISTS(SELECT 1 FROM invite_codes WHERE code = v_code) INTO v_exists;
        
        EXIT WHEN NOT v_exists;
    END LOOP;
    
    -- Insert invite code
    INSERT INTO invite_codes (code, group_id, created_by)
    VALUES (v_code, p_group_id, p_created_by);
    
    RETURN v_code;
END;
$$;

-- =====================================================
-- SEED DATA (Optional - for testing)
-- =====================================================

-- Create a sample group
-- INSERT INTO groups (name, description, max_members)
-- VALUES ('Study Masters', 'A dedicated study group for excellence', 20);

-- =====================================================
-- COMMENTS
-- =====================================================

COMMENT ON TABLE groups IS 'Study groups with maximum 20 members';
COMMENT ON TABLE profiles IS 'User profiles linked to auth.users';
COMMENT ON TABLE invite_codes IS 'One-time use invitation codes for group access';
COMMENT ON TABLE study_sessions IS 'Individual study session records';
COMMENT ON TABLE challenges IS 'Group study challenges with targets';
COMMENT ON TABLE challenge_progress IS 'User progress on challenges';
