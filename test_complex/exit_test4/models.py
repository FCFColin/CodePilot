class User:
    """用户模型类"""

    def __init__(self, name: str, email: str, age: int):
        self.name = name
        self.email = email
        self.age = age

    def __repr__(self) -> str:
        return f"User(name='{self.name}', email='{self.email}', age={self.age})"

    def __eq__(self, other) -> bool:
        if not isinstance(other, User):
            return False
        return self.name == other.name and self.email == other.email and self.age == other.age
