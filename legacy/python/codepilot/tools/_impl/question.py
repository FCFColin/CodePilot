import sys
import codepilot_tools._impl.question as _real
sys.modules[__name__] = _real
