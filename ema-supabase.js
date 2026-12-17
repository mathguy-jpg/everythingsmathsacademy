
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
    cfg.SUPABASE_ANON_KEY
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
      return data;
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

    // SEND A SUPABASE REAUTHENTICATION CODE TO THE VERIFIED ACCOUNT EMAIL
    async sendPasswordChangeCode() {
      const { data, error } = await client.auth.getUser();
      const user = data?.user;

      if (error || !user || !user.email) {
        throw new Error('Your account could not be verified. Please log in again.');
      }

      if (!user.email_confirmed_at) {
        throw new Error('Your account email has not been confirmed. Please contact EMA before changing your password.');
      }

      const { error: reauthError } = await client.auth.reauthenticate();
      if (reauthError) throw reauthError;

      return user.email;
    },

    // CHANGE PASSWORD ONLY WITH THE ONE-TIME REAUTHENTICATION NONCE
    async verifyPasswordChangeCode(nonce, newPassword) {
      const cleanNonce = String(nonce || '').trim();

      if (!cleanNonce || !newPassword) {
        throw new Error('Please enter the email verification code and your new password.');
      }

      const { data: beforeData, error: beforeError } = await client.auth.getUser();
      const beforeUser = beforeData?.user;

      if (beforeError || !beforeUser || !beforeUser.email || !beforeUser.email_confirmed_at) {
        throw new Error('Your verified account session has expired. Please log in again.');
      }

      const { data, error } = await client.auth.updateUser({
        password: newPassword,
        nonce: cleanNonce
      });

      if (error) throw error;

      if (!data?.user || data.user.id !== beforeUser.id) {
        throw new Error('The password update could not be matched to your verified account.');
      }

      return data;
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
    // PASSWORD UPDATES MUST INCLUDE THE EMAIL REAUTHENTICATION NONCE
    async updatePassword(newPassword, nonce) {
      const cleanNonce = String(nonce || '').trim();
      if (!cleanNonce) {
        throw new Error('Email verification is required before changing your password.');
      }

      const { data, error } = await client.auth.updateUser({
        password: newPassword,
        nonce: cleanNonce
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
