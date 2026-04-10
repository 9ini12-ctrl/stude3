CREATE EXTENSION IF NOT EXISTS "pgcrypto";

DO $$ BEGIN
  CREATE TYPE user_role AS ENUM ('admin', 'supervisor', 'reader');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE user_gender AS ENUM ('male', 'female');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role user_role NOT NULL,
  gender user_gender NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS learners (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name TEXT NOT NULL,
  supervisor_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reader_id UUID REFERENCES users(id) ON DELETE SET NULL,
  is_graduated BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (full_name, supervisor_id)
);

CREATE TABLE IF NOT EXISTS recitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  learner_id UUID NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  part_number INT NOT NULL CHECK (part_number BETWEEN 1 AND 30),
  completed BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (learner_id, part_number)
);

CREATE TABLE IF NOT EXISTS attendance (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  learner_id UUID NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  day_number INT NOT NULL CHECK (day_number BETWEEN 1 AND 12),
  present BOOLEAN NOT NULL DEFAULT FALSE,
  pre_test BOOLEAN NOT NULL DEFAULT FALSE,
  post_test BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (learner_id, day_number)
);

CREATE TABLE IF NOT EXISTS performance_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  learner_id UUID NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  task_number INT NOT NULL CHECK (task_number BETWEEN 1 AND 8),
  completed BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (learner_id, task_number)
);

CREATE TABLE IF NOT EXISTS final_exams (
  learner_id UUID PRIMARY KEY REFERENCES learners(id) ON DELETE CASCADE,
  score NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (score >= 0 AND score <= 100),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION seed_learner_defaults()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO recitations (learner_id, part_number)
  SELECT NEW.id, gs FROM generate_series(1,30) gs;

  INSERT INTO attendance (learner_id, day_number)
  SELECT NEW.id, gs FROM generate_series(1,12) gs;

  INSERT INTO performance_tasks (learner_id, task_number)
  SELECT NEW.id, gs FROM generate_series(1,8) gs;

  INSERT INTO final_exams (learner_id, score)
  VALUES (NEW.id, 0);

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS learners_seed_defaults ON learners;
CREATE TRIGGER learners_seed_defaults
AFTER INSERT ON learners
FOR EACH ROW EXECUTE FUNCTION seed_learner_defaults();

CREATE INDEX IF NOT EXISTS idx_learners_supervisor_id ON learners(supervisor_id);
CREATE INDEX IF NOT EXISTS idx_learners_reader_id ON learners(reader_id);
CREATE INDEX IF NOT EXISTS idx_users_role_gender ON users(role, gender);
