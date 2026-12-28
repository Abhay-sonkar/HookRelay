# 3-minute demo
- 0:00 Problem: webhooks get lost when receivers fail. Show the diagram.
- 0:30 Start with RECEIVER_MODE=500. Send one event; show 202.
- 1:00 Dashboard: retry_scheduled, attempts growing with longer average waits.
- 1:30 Restart the receiver with 200. Show the delivery succeed with history kept.
- 2:10 Receiver logs: signatureValid=true. Explain HMAC in one sentence.
- 2:30 State at-least-once and one limitation.
