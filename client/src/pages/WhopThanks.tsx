/** Return page after a Whop checkout. Display only: credits are granted by the signed webhook, never from this URL. */
export default function WhopThanks() {
  const status = new URLSearchParams(window.location.search).get("status");
  const ok = status === "succeeded";
  const failed = status === "failed" || status === "canceled";
  return (
    <main style={{ minHeight: "100vh", background: "#0b0f0c", color: "#E8E1D1", display: "grid", placeItems: "center", padding: 24, fontFamily: "system-ui, sans-serif" }}>
      <meta name="robots" content="noindex" />
      <section style={{ maxWidth: 480, textAlign: "center" }}>
        <h1 style={{ fontFamily: "Georgia, serif", color: "#C9A24B" }}>{ok ? "Thank you" : failed ? "Payment did not go through" : "Confirming your payment"}</h1>
        <p>{ok ? "Your credits arrive within a minute. Go back to Amplify on Whop to see your balance." : failed ? "You were not charged. Go back to Amplify on Whop to try again." : "This can take a moment. Your balance updates once the payment is confirmed."}</p>
      </section>
    </main>
  );
}
