from setuptools import setup, find_packages

setup(
    name="todo-cli",
    version="1.0.0",
    packages=find_packages(),
    install_requires=["click"],
    entry_points={
        "console_scripts": [
            "todo=todo.cli:cli",
        ],
    },
    python_requires=">=3.8",
)
