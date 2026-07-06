import sys
import codepilot_tools._impl.lsp as _real
sys.modules[__name__] = _real
