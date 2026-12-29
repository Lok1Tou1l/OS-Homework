# Semaphore Quest Security Specification

## 1. Data Invariants
- Every user profile at `/users/{userId}` belongs strictly to `request.auth.uid == userId` and never contains `email` or role escalation fields (`role`, `isAdmin`).
- Every private info doc at `/users/{userId}/private/info` holds the user's verified `email` and is readable only by the owner or verified admin (`touillokman14@gmail.com`).
- Every submission at `/submissions/{submissionId}` has `ownerId == request.auth.uid`, valid `problem`/`language`/`analysisStatus`/`letterGrade` enums, `studentEmail == request.auth.token.email`, `numericScore` in `0..100` (or `null`), bounded `code` (`<= 16000` chars), and server-generated `createdAt == request.time`.
- Students can only read and list their own submissions (`resource.data.ownerId == request.auth.uid`) and cannot modify or delete submissions after creation.
- Only verified admins (`request.auth.token.email_verified == true && request.auth.token.email == 'touillokman14@gmail.com'` or an `/admins/{uid}` marker) can read/list all users, private emails, and all submissions, or delete/manage records.

## 2. Adversarial "Dirty Dozen" Payloads (All Must Be Denied)
1. **Unauthenticated read/write**: Read `/submissions` or write `/submissions/s1` with `auth == null`.
2. **Email spoofing**: Read `/submissions` as `email: "touillokman14@gmail.com"` with `email_verified: false`.
3. **Self-assigned admin**: Create `/admins/{myUid}` as a regular student.
4. **Shadow role field on user profile**: Create `/users/{myUid}` containing extra field `isAdmin: true` or `role: "admin"`.
5. **Cross-user PII leak**: Student A calls `get` on `/users/{studentB}/private/info`.
6. **Blanket submissions list**: Student A lists `/submissions` without `where('ownerId', '==', studentA)`.
7. **Owner ID spoofing**: Student A creates `/submissions/s1` with `ownerId: studentB`.
8. **Email mismatch on submission**: Student A creates `/submissions/s1` with `studentEmail: "fake@evil.com"`.
9. **Score out of bounds**: Student creates `/submissions/s1` with `numericScore: 999`.
10. **Client-forged timestamp**: Student creates `/submissions/s1` with `createdAt: "2020-01-01T00:00:00Z"`.
11. **ID poisoning**: Student creates `/submissions/{1500-char-junk}` or ID with spaces/slashes.
12. **Tampering with graded record**: Student updates an existing `/submissions/s1` to change `letterGrade: "A+"`.
