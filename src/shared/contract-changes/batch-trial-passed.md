`BatchTrial` adds the optional `passed: true` flag recording that checks at the early run's commit last read green (including via a declared pass), cleared when checks read red, pending or the run is replaced.
Older records without `passed` read as not yet passed, and older builds strip the optional field on save without losing the run.
