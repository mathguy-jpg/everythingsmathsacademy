
/* EMA shared browser integration.
   Load config.js, Supabase v2 CDN, then this file.
*/
(() => {
  const cfg = window.EMA_CONFIG || {};

  if (
    !cfg.SUPABASE_URL ||
    !cfg.SUPABASE_ANON_KEY ||
    !window.supabase
  ) {
    console.warn(
      'EMA: configure Supabase URL/key and load supabase-js v2 first.'
    );
    return;
  }

  const client = window.supabase.createClient(
    cfg.SUPABASE_URL,
    cfg.SUPABASE_ANON_KEY,
    {
      auth: {
        // Supabase JS requires this opt-in for its passkey APIs.
        experimental: { passkey: true }
      }
    }
  );

  window.EMA = {
    db: client,

    // VERIFY LOGGED-IN USER AND LEARNER PROFILE
    async requireSession(allowedRoles = []) {
      const {
        data: { user },
        error
      } = await client.auth.getUser();

      if (error || !user) {
        window.location.replace('login.html');
        return null;
      }

      const {
        data: profile,
        error: pErr
      } = await client
        .from('profiles')
        .select('*')
        .eq('id', user.id)
        .single();

      if (
        profile && profile.is_demo && profile.demo_expires_at &&
        new Date(profile.demo_expires_at).getTime() <= Date.now()
      ) {
        await client.auth.signOut();
        window.location.replace('lessons.html?demo=expired');
        return null;
      }

      if (
        pErr ||
        !profile ||
        profile.status !== 'active' ||
        (
          allowedRoles.length &&
          !allowedRoles.includes(profile.role)
        )
      ) {
        await client.auth.signOut();
        window.location.replace('login.html');
        return null;
      }

      window.EMA_PROFILE = profile;
      return profile;
    },

    // LOGIN USING EMAIL OR LEARNER NUMBER
    async signIn(identifier, password) {
      let email = identifier.trim();

      if (!email.includes('@')) {
        const {
          data,
          error
        } = await client.rpc(
          'ema_email_for_student_number',
          {
            p_student_number: email
          }
        );

        if (error || !data) {
          throw new Error(
            'Student number not found or account not active.'
          );
        }

        email = data;
      }

      const {
        data,
        error
      } = await client.auth.signInWithPassword({
        email,
        password
      });

      if (error) throw error;

      const { data: profile } = await client
        .from('profiles')
        .select('is_demo,demo_expires_at,status')
        .eq('id', data.user.id)
        .maybeSingle();

      if (profile?.is_demo && profile.demo_expires_at &&
          new Date(profile.demo_expires_at).getTime() <= Date.now()) {
        await client.auth.signOut();
        window.location.replace('lessons.html?demo=expired');
        throw new Error('Your 3-day demo has ended. Choose a subscription on Our Lessons to continue learning.');
      }

      if (!profile || profile.status !== 'active') {
        await client.auth.signOut();
        throw new Error('This EMA account is no longer active. Please contact the academy if you believe this is a mistake.');
      }

      return data;
    },

    // PASSKEY / BIOMETRIC SIGN-IN (Face ID, Touch ID, Windows Hello, device PIN)
    async signInWithPasskey(options = {}) {
      if (!window.PublicKeyCredential || !navigator.credentials) {
        throw new Error('This browser or device does not support passkeys. Please use your normal login.');
      }
      const { data, error } = await client.auth.signInWithPasskey(options);
      if (error) throw error;
      return data;
    },

    // REGISTER A PASSKEY FOR THE CURRENTLY SIGNED-IN USER
    async registerPasskey() {
      if (!window.PublicKeyCredential || !navigator.credentials) {
        throw new Error('This browser or device does not support passkeys.');
      }
      const { data, error } = await client.auth.registerPasskey();
      if (error) throw error;
      return data;
    },

    async hasPasskeys() {
      const { data, error } = await client.auth.passkey.list();
      if (error) throw error;
      return Array.isArray(data) && data.length > 0;
    },

    // EXISTING FORGOTTEN-PASSWORD EMAIL FUNCTION
    async sendPasswordReset(email) {
      const redirectTo =
        'https://www.everythingsmathsacademy.website/reset-password.html';

      const {
        error
      } = await client.auth.resetPasswordForEmail(
        email.trim(),
        {
          redirectTo: redirectTo
        }
      );

      if (error) throw error;
    },

// VERIFY FORGOTTEN-PASSWORD CODE AND SET NEW PASSWORD
async verifyPasswordRecoveryCode(email, token, newPassword) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanToken = String(token || '').trim();

  if (!cleanEmail || !cleanToken || !newPassword) {
    throw new Error('Please enter your email, verification code and new password.');
  }

  const { data, error } = await client.auth.verifyOtp({
    email: cleanEmail,
    token: cleanToken,
    type: 'recovery'
  });

  if (error) throw error;

  if (!data.user) {
    throw new Error('Verification failed. Please request a new code.');
  }

  const { error: passwordError } = await client.auth.updateUser({
    password: newPassword
  });

  if (passwordError) throw passwordError;

  return data;
},
    // UPDATE PASSWORD FOR AN AUTHENTICATED USER
    async updatePassword(newPassword) {
      const {
        data,
        error
      } = await client.auth.updateUser({
        password: newPassword
      });

      if (error) throw error;
      return data;
    },

    // LOGOUT
    async signOut() {
      await client.auth.signOut();
      window.location.replace('login.html');
    },

    // GET LEARNER'S ASSESSMENT RESULTS
    async getMyResults() {
      const {
        data,
        error
      } = await client
        .from('assessment_results')
        .select(
          '*, assessments(title, subject, grade, max_score)'
        )
        .order(
          'submitted_at',
          {
            ascending: false
          }
        );

      if (error) throw error;
      return data || [];
    },

    // GET PUBLISHED ASSESSMENTS
    async listPublishedAssessments(subject, grade) {
      let q = client
        .from('assessments')
        .select('*')
        .eq('published', true)
        .order(
          'created_at',
          {
            ascending: false
          }
        );

      if (subject) {
        q = q.eq('subject', subject);
      }

      if (grade) {
        q = q.eq('grade', grade);
      }

      const {
        data,
        error
      } = await q;

      if (error) throw error;
      return data || [];
    }
  };
})();
