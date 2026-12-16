/**
 * EVERYTHING'S MATHS ACADEMY — ANNOUNCEMENT EMAIL RELAY
 * This version is for the announcement payload used by ema-send-announcement-email.
 * Keep the existing authentication-email relay deployment separate unless its
 * complete handler has also been deliberately merged and tested.
 */

const EMA_SECRET_PROPERTY = "EMA_MAILER_SECRET";
const EMA_SENDER_NAME = "Everything's Maths Academy";

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse({ success: false, message: "Missing request data." });
    }

    const payload = JSON.parse(e.postData.contents);
    const savedSecret = PropertiesService.getScriptProperties().getProperty(EMA_SECRET_PROPERTY);

    if (!savedSecret || !payload.secret || payload.secret !== savedSecret) {
      return jsonResponse({ success: false, message: "Unauthorized request." });
    }

    const title = String(payload.title || "").trim();
    const body = String(payload.body || "").trim();
    const recipients = payload.recipients;
    const logoUrl = String(payload.logo_url || "https://everythingsmathsacademy.website/logo.png.png");
    const websiteUrl = String(payload.website_url || "https://everythingsmathsacademy.website").replace(/\/$/, "");

    if (!title || !body || !Array.isArray(recipients) || recipients.length === 0) {
      return jsonResponse({ success: false, message: "Invalid announcement or recipient list." });
    }
    if (recipients.length > 100) {
      return jsonResponse({ success: false, message: "Recipient limit exceeded." });
    }

    let logoBlob = null;
    try {
      const response = UrlFetchApp.fetch(logoUrl, { muteHttpExceptions: true, followRedirects: true });
      if (response.getResponseCode() >= 200 && response.getResponseCode() < 300) {
        logoBlob = response.getBlob().setName("ema-logo.png");
      }
    } catch (logoError) {
      console.warn("EMA logo could not be fetched; using the public logo URL fallback.");
    }

    let sent = 0;
    const failures = [];

    recipients.forEach(function(recipient) {
      const name = String(recipient.name || "Learner").trim();
      const email = String(recipient.email || "").trim();
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        failures.push(email || "Invalid recipient");
        return;
      }

      const safeName = escapeHtml(name);
      const safeTitle = escapeHtml(title);
      const safeBody = escapeHtml(body).replace(/\r?\n/g, "<br>");
      const logoMarkup = logoBlob
        ? '<img src="cid:emaLogo" alt="Everything\'s Maths Academy" style="display:block;width:100%;max-width:420px;max-height:150px;object-fit:contain;margin:0 auto">'
        : '<img src="' + escapeHtml(logoUrl) + '" alt="Everything\'s Maths Academy" style="display:block;width:100%;max-width:420px;max-height:150px;object-fit:contain;margin:0 auto">';
      const htmlBody =
        '<div style="margin:0;padding:24px 10px;background:#f2f5fb;font-family:Arial,sans-serif;color:#263238">' +
        '<div style="max-width:640px;margin:0 auto;background:#fff;border-radius:16px;overflow:hidden;border:1px solid #e2e8f0">' +
        '<div style="background:#fff;padding:22px 24px 18px;text-align:center;border-bottom:5px solid #ffd700">' +
        logoMarkup +
        '<div style="margin-top:12px;color:#001f66;font-size:12px;font-weight:bold;letter-spacing:2px">LEARN • GROW • ACHIEVE</div></div>' +
        '<div style="height:7px;background:linear-gradient(90deg,#001f66,#1565c0,#16a9e8,#ffd700)"></div>' +
        '<div style="padding:28px 26px">' +
        '<p style="margin:0 0 18px">Dear ' + safeName + ',</p>' +
        '<h1 style="margin:0 0 18px;color:#001f66;font-size:24px;line-height:1.3">' + safeTitle + '</h1>' +
        '<div style="font-size:15px;line-height:1.8;color:#334155">' + safeBody + '</div>' +
        '<div style="text-align:center;margin:28px 0 10px"><a href="' + escapeHtml(websiteUrl) + '" style="display:inline-block;background:#001f66;color:#fff;text-decoration:none;font-weight:bold;padding:13px 24px;border-radius:9px">Explore EMA</a></div>' +
        '<p style="margin:26px 0 0">Kind regards,<br><strong>Everything\'s Maths Academy</strong></p></div>' +
        '<div style="background:#f7f9fd;padding:18px 22px;text-align:center;font-size:12px;line-height:1.6;color:#64748b">' +
        'You received this email because you opted in to regular EMA updates.<br>' +
        '<a href="' + escapeHtml(websiteUrl + "/email-preferences.html") + '" style="color:#1565c0">Manage email preferences</a>' +
        '<br>Supporting academic excellence.</div></div></div>';

      const plainBody = "Dear " + name + ",\n\n" + body + "\n\nExplore EMA: " + websiteUrl +
        "\nManage email preferences: " + websiteUrl + "/email-preferences.html" +
        "\n\nKind regards,\nEverything's Maths Academy";

      try {
        const options = {
          to: email,
          subject: title,
          body: plainBody,
          htmlBody: htmlBody,
          name: EMA_SENDER_NAME
        };
        if (logoBlob) options.inlineImages = { emaLogo: logoBlob };
        MailApp.sendEmail(options);
        sent++;
      } catch (error) {
        failures.push(email);
        console.error("EMA email delivery failed for one recipient.");
      }
    });

    return jsonResponse({
      success: failures.length === 0,
      sent: sent,
      failed: failures.length,
      failedRecipients: failures
    });
  } catch (error) {
    console.error("EMA announcement relay request failed.");
    return jsonResponse({ success: false, message: "Request could not be processed." });
  }
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, function(character) {
    return {
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;"
    }[character];
  });
}

function jsonResponse(data) {
  return ContentService.createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}
