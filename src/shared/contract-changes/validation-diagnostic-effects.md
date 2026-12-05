A live-validation effect request (`report.validation` with kind `request`, kept on the task's delivery record) may carry an optional `diagnosticFor`: the id of a finding that blocks in the review of its version, whose evidence the effect gathers.
A review with code findings that keeps that finding clears such an effect when it names it; it clears neither the finding nor the code.
An older side ignores `diagnosticFor` and treats the request as an ordinary effect, which only a review that clears the code clears.
