# Course Platform

An online course marketplace where instructors sell courses and students learn from them.

## Language

### Analytics

**Course completion**:
A student has completed a course when every lesson in it is marked complete by that student.
_Avoid_: Course finished, graduated

**Started student**:
An enrolled student who has begun at least one lesson in the course.
_Avoid_: Active student, engaged student

**Started rate**:
The share of enrolled students who are started students.

**Completion rate**:
The share of started students who reached course completion. Students who never started are excluded.
_Avoid_: Finish rate, graduation rate

**Revenue**:
The gross sum of what students paid for a course. Refunds are not modelled, so nothing is subtracted.
_Avoid_: Earnings, income, sales amount

**Units sold**:
The number of seats sold for a course: 1 for a self-purchase, N for a team purchase of N seats, whether or not the seats have been redeemed. Free enrollments count as units but add no revenue.
_Avoid_: Sales count, orders, purchase count

**Seat**:
One student's access to a course, sold either individually or as part of a team purchase.

**Reached lesson**:
A student has reached a lesson once they have opened it (a progress record exists for them and that lesson).

**Drop-off point**:
A lesson where the gap between students who reached it and students who completed it is large. Each module also has a roll-up of its lessons.
_Avoid_: Churn point, exit point
